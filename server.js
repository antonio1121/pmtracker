require('dotenv').config();
const express = require('express');
const session = require('express-session');
const passport = require('passport');
const LocalStrategy = require('passport-local').Strategy;
const bcrypt = require('bcryptjs');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Import SimpleWebAuthn helpers
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');

// Initialize Express App
const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === 'production';
const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
// Cookie security and proxy trust are derived from APP_URL, not NODE_ENV.
// This lets the app run over plain HTTP on a local/VPN network (APP_URL=http://...)
// while automatically hardening when served over HTTPS via Caddy (APP_URL=https://...).
// To switch to HTTPS: update APP_URL and RP_ID in .env — no code changes needed.
const useSecureCookies = appUrl.startsWith('https://');

// Activates only when behind a real HTTPS reverse proxy (Caddy).
// Required so Express sees the correct client IP and protocol through the proxy.
if (useSecureCookies) {
  app.set('trust proxy', 1);
}

// Setup Session configuration
const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) {
  if (isProduction) {
    console.error('FATAL: SESSION_SECRET environment variable is not set. Refusing to start in production.');
    process.exit(1);
  } else {
    console.warn('WARNING: SESSION_SECRET not set. Using insecure default for local dev only.');
  }
}

app.use(session({
  secret: sessionSecret || 'dev_only_insecure_secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: useSecureCookies,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000 // 1 day
  }
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(passport.initialize());
app.use(passport.session());

// Database Configuration
const dbPath = process.env.DATABASE_PATH || path.join(__dirname, 'database.sqlite');
const dbDir = path.dirname(dbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new sqlite3.Database(dbPath);

// Promise-based Database helpers
const dbRun = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function(err) {
    if (err) reject(err);
    else resolve(this);
  });
});

const dbGet = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => {
    if (err) reject(err);
    else resolve(row);
  });
});

const dbAll = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => {
    if (err) reject(err);
    else resolve(rows);
  });
});

// WebAuthn constants
const expectedOrigin = appUrl;
let rpID = 'localhost';
try {
  const urlObj = new URL(appUrl);
  rpID = process.env.RP_ID || urlObj.hostname;
} catch (e) {
  console.error('Invalid APP_URL configured, defaulting RP_ID to localhost:', e.message);
}
const rpName = process.env.RP_NAME || 'CoreIT AI Project Tracker';

console.log(`WebAuthn Configured: RP_ID="${rpID}", expectedOrigin="${expectedOrigin}"`);

// Database Tables Initialization
async function initDatabase() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      display_name TEXT,
      avatar_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      public_key TEXT NOT NULL,
      counter INTEGER DEFAULT 0,
      transports TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT CHECK(status IN ('backlog', 'planning', 'in_progress', 'review', 'completed')) DEFAULT 'backlog',
      priority TEXT CHECK(priority IN ('low', 'medium', 'high')) DEFAULT 'medium',
      owner_id INTEGER,
      department TEXT,
      due_date TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(owner_id) REFERENCES users(id)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      is_completed INTEGER DEFAULT 0,
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
    )
  `);

  // Seed data if database is empty
  const userCount = await dbGet('SELECT COUNT(*) as count FROM users');
  if (userCount.count === 0) {
    const u1Email = process.env.USER1_EMAIL;
    const u1Name  = process.env.USER1_NAME;
    const u1Pass  = process.env.USER1_PASSWORD;
    const u2Email = process.env.USER2_EMAIL;
    const u2Name  = process.env.USER2_NAME;
    const u2Pass  = process.env.USER2_PASSWORD;

    if (!u1Email || !u1Pass || !u2Email || !u2Pass) {
      console.warn('WARNING: USER1_*/USER2_* env vars not set — skipping user seed. Set them in .env and delete database.sqlite to re-seed.');
    } else {
      console.log('Seeding database with configured user accounts...');

      const hash1 = await bcrypt.hash(u1Pass, 10);
      const hash2 = await bcrypt.hash(u2Pass, 10);

      const avatar1 = `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(u1Email)}`;
      const avatar2 = `https://api.dicebear.com/7.x/adventurer/svg?seed=${encodeURIComponent(u2Email)}`;

      const r1 = await dbRun(
        'INSERT INTO users (email, password_hash, display_name, avatar_url) VALUES (?, ?, ?, ?)',
        [u1Email.toLowerCase().trim(), hash1, u1Name || u1Email, avatar1]
      );
      const r2 = await dbRun(
        'INSERT INTO users (email, password_hash, display_name, avatar_url) VALUES (?, ?, ?, ?)',
        [u2Email.toLowerCase().trim(), hash2, u2Name || u2Email, avatar2]
      );

      const u1Id = r1.lastID;
      const u2Id = r2.lastID;

      console.log('Database successfully seeded with user accounts!');
      console.log(`  User 1: ${u1Email}`);
      console.log(`  User 2: ${u2Email}`);

      // Optional starter project so the board isn't empty on first login
      const p1 = await dbRun(`
        INSERT INTO projects (title, description, status, priority, owner_id, department, due_date)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `, ['Getting Started', 'Your first project — edit or delete this once you\'re set up.', 'planning', 'medium', u1Id, 'General', null]);

      await dbRun('INSERT INTO tasks (project_id, title, is_completed) VALUES (?, ?, ?)', [p1.lastID, 'Set up DuckDNS + Caddy for HTTPS', 0]);
      await dbRun('INSERT INTO tasks (project_id, title, is_completed) VALUES (?, ?, ?)', [p1.lastID, 'Register a Passkey in Security & Access', 0]);
    }
  }
}

initDatabase().catch(err => {
  console.error('Error initializing database:', err);
});

// Passport Setup - Serializers
passport.serializeUser((user, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
  try {
    const user = await dbGet('SELECT id, email, display_name, avatar_url FROM users WHERE id = ?', [id]);
    done(null, user);
  } catch (err) {
    done(err);
  }
});

// Passport Local Strategy for Email/Password
passport.use(new LocalStrategy({
  usernameField: 'email',
  passwordField: 'password'
}, async (email, password, done) => {
  try {
    const user = await dbGet('SELECT * FROM users WHERE email = ?', [email.toLowerCase().trim()]);
    if (!user) {
      return done(null, false, { message: 'Incorrect email or password.' });
    }
    if (!user.password_hash) {
      return done(null, false, { message: 'This account login is configured via third-party auth (Google/Passkey).' });
    }
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return done(null, false, { message: 'Incorrect email or password.' });
    }
    return done(null, user);
  } catch (err) {
    return done(err);
  }
}));

// Authentication Middleware
function ensureAuthenticated(req, res, next) {
  if (req.isAuthenticated()) {
    return next();
  }
  res.status(401).json({ error: 'Unauthorized. Please log in.' });
}

// ----------------------------------------------------
// AUTHENTICATION API ROUTES
// ----------------------------------------------------

// Registration is disabled — accounts are provisioned via environment variables on first run
app.post('/auth/register', (req, res) => {
  res.status(403).json({ error: 'Registration is not open. Contact the administrator.' });
});

// Traditional Local Login
app.post('/auth/login', (req, res, next) => {
  passport.authenticate('local', (err, user, info) => {
    if (err) return res.status(500).json({ error: 'Authentication error occurred.' });
    if (!user) return res.status(400).json({ error: info ? info.message : 'Invalid credentials.' });

    req.login(user, (err) => {
      if (err) return res.status(500).json({ error: 'Failed to establish session.' });
      return res.json({ success: true, user: { id: user.id, email: user.email, display_name: user.display_name, avatar_url: user.avatar_url } });
    });
  })(req, res, next);
});

// Logout Route
app.post('/auth/logout', (req, res) => {
  req.logout((err) => {
    if (err) return res.status(500).json({ error: 'Error logging out.' });
    res.json({ success: true });
  });
});

// Check auth status
app.get('/auth/status', (req, res) => {
  if (req.isAuthenticated()) {
    res.json({ authenticated: true, user: req.user });
  } else {
    res.json({ authenticated: false });
  }
});

// ----------------------------------------------------
// WEBAUTHN (PASSKEYS) ROUTES
// ----------------------------------------------------

// 1. Generate Registration Options
app.post('/auth/passkey/register-options', ensureAuthenticated, async (req, res) => {
  try {
    const user = req.user;
    
    // Retrieve any existing keys for this user
    const userPasskeys = await dbAll('SELECT id, public_key, counter FROM passkeys WHERE user_id = ?', [user.id]);
    
    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userID: String(user.id),
      userName: user.email,
      userDisplayName: user.display_name,
      // Require attestation format to be none for wider browser support
      attestationType: 'none',
      // Allow user to register multiple keys
      excludeCredentials: userPasskeys.map(key => ({
        id: Buffer.from(key.id, 'base64url'),
        type: 'public-key',
      })),
      authenticatorSelection: {
        residentKey: 'required',
        userVerification: 'preferred',
      },
    });

    // Save the challenge in the user's session
    req.session.currentChallenge = options.challenge;
    
    res.json(options);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error generating registration options.' });
  }
});

// 2. Verify Registration Response
app.post('/auth/passkey/register-verify', ensureAuthenticated, async (req, res) => {
  try {
    const user = req.user;
    const { body } = req;
    
    const expectedChallenge = req.session.currentChallenge;
    if (!expectedChallenge) {
      return res.status(400).json({ error: 'Registration session expired. Try again.' });
    }
    
    req.session.currentChallenge = undefined; // Clear challenge

    const verification = await verifyRegistrationResponse({
      response: body,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: false,
    });

    const { verified, registrationInfo } = verification;

    if (verified && registrationInfo) {
      const { credentialPublicKey, credentialID, counter } = registrationInfo;

      // Serialize public key and ID to base64url for database storage
      const publicKeyBase64 = Buffer.from(credentialPublicKey).toString('base64url');
      const credentialIdBase64 = Buffer.from(credentialID).toString('base64url');
      const transportsJson = JSON.stringify(body.response.transports || []);

      // Store in SQLite
      await dbRun(
        'INSERT INTO passkeys (id, user_id, public_key, counter, transports) VALUES (?, ?, ?, ?, ?)',
        [credentialIdBase64, user.id, publicKeyBase64, counter, transportsJson]
      );

      res.json({ verified: true });
    } else {
      res.status(400).json({ error: 'Passkey verification failed.' });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error verifying passkey registration.' });
  }
});

// 3. Generate Authentication (Login) Options
app.post('/auth/passkey/login-options', async (req, res) => {
  try {
    const { email } = req.body;
    let allowedCredentials = [];

    // If email is provided, we can look up and filter by their specific registered passkeys.
    // Otherwise, it triggers a "discoverable credential" flow where the authenticator presents registered keys.
    if (email) {
      const user = await dbGet('SELECT id FROM users WHERE email = ?', [email.toLowerCase().trim()]);
      if (user) {
        const userPasskeys = await dbAll('SELECT id FROM passkeys WHERE user_id = ?', [user.id]);
        allowedCredentials = userPasskeys.map(key => ({
          id: Buffer.from(key.id, 'base64url'),
          type: 'public-key',
        }));
      }
    }

    const options = await generateAuthenticationOptions({
      rpID,
      allowCredentials: allowedCredentials,
      userVerification: 'preferred',
    });

    req.session.currentChallenge = options.challenge;
    res.json(options);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error generating login options.' });
  }
});

// 4. Verify Authentication (Login) Response
app.post('/auth/passkey/login-verify', async (req, res) => {
  try {
    const { body } = req;
    const expectedChallenge = req.session.currentChallenge;
    
    if (!expectedChallenge) {
      return res.status(400).json({ error: 'Login session expired. Try again.' });
    }
    
    req.session.currentChallenge = undefined; // Clear challenge

    // Look up the credential in our DB to get the public key and current counter
    const credentialId = body.id;
    const dbPasskey = await dbGet('SELECT * FROM passkeys WHERE id = ?', [credentialId]);
    if (!dbPasskey) {
      return res.status(400).json({ error: 'Credential not recognized by this server.' });
    }

    const dbUser = await dbGet('SELECT * FROM users WHERE id = ?', [dbPasskey.user_id]);
    if (!dbUser) {
      return res.status(400).json({ error: 'User associated with credential not found.' });
    }

    // Convert keys back to Buffer for verification
    const publicKeyBuffer = Buffer.from(dbPasskey.public_key, 'base64url');
    const credentialIdBuffer = Buffer.from(dbPasskey.id, 'base64url');

    const verification = await verifyAuthenticationResponse({
      response: body,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      credential: {
        id: credentialIdBuffer,
        publicKey: publicKeyBuffer,
        counter: dbPasskey.counter,
        transports: JSON.parse(dbPasskey.transports || '[]'),
      },
      requireUserVerification: false,
    });

    const { verified, authenticationInfo } = verification;

    if (verified && authenticationInfo) {
      // Update database counter
      await dbRun('UPDATE passkeys SET counter = ? WHERE id = ?', [authenticationInfo.newCounter, credentialId]);

      // Establish Passport session
      const user = {
        id: dbUser.id,
        email: dbUser.email,
        display_name: dbUser.display_name,
        avatar_url: dbUser.avatar_url
      };

      req.login(user, (err) => {
        if (err) return res.status(500).json({ error: 'Failed to establish login session.' });
        return res.json({ verified: true, user });
      });
    } else {
      res.status(400).json({ error: 'Passkey verification failed.' });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error verifying passkey login.' });
  }
});


// ----------------------------------------------------
// REST API FOR PROJECTS (PROTECTED)
// ----------------------------------------------------

// Get user profile
app.get('/api/me', ensureAuthenticated, (req, res) => {
  res.json(req.user);
});

// Get all projects with tasks and owners
app.get('/api/projects', ensureAuthenticated, async (req, res) => {
  try {
    const projects = await dbAll(`
      SELECT p.*, u.display_name as owner_name, u.avatar_url as owner_avatar
      FROM projects p
      LEFT JOIN users u ON p.owner_id = u.id
      ORDER BY p.created_at DESC
    `);

    // Fetch tasks for each project
    const projectsWithTasks = await Promise.all(projects.map(async (project) => {
      const tasks = await dbAll('SELECT * FROM tasks WHERE project_id = ?', [project.id]);
      project.tasks = tasks.map(t => ({
        id: t.id,
        title: t.title,
        is_completed: !!t.is_completed
      }));
      return project;
    }));

    res.json(projectsWithTasks);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error fetching projects.' });
  }
});

// Create a new project
app.post('/api/projects', ensureAuthenticated, async (req, res) => {
  const { title, description, status, priority, owner_id, department, due_date } = req.body;
  if (!title) {
    return res.status(400).json({ error: 'Project title is required.' });
  }

  try {
    const result = await dbRun(`
      INSERT INTO projects (title, description, status, priority, owner_id, department, due_date)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [
      title,
      description || '',
      status || 'backlog',
      priority || 'medium',
      owner_id || req.user.id,
      department || 'General',
      due_date || null
    ]);

    const project = await dbGet(`
      SELECT p.*, u.display_name as owner_name, u.avatar_url as owner_avatar
      FROM projects p
      LEFT JOIN users u ON p.owner_id = u.id
      WHERE p.id = ?
    `, [result.lastID]);
    project.tasks = [];

    res.status(210).json(project);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error creating project.' });
  }
});

// Update project details
app.put('/api/projects/:id', ensureAuthenticated, async (req, res) => {
  const { id } = req.params;
  const { title, description, status, priority, owner_id, department, due_date } = req.body;
  if (!title) {
    return res.status(400).json({ error: 'Project title is required.' });
  }

  try {
    const existing = await dbGet('SELECT id FROM projects WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    await dbRun(`
      UPDATE projects 
      SET title = ?, description = ?, status = ?, priority = ?, owner_id = ?, department = ?, due_date = ?
      WHERE id = ?
    `, [title, description, status, priority, owner_id, department, due_date, id]);

    const project = await dbGet(`
      SELECT p.*, u.display_name as owner_name, u.avatar_url as owner_avatar
      FROM projects p
      LEFT JOIN users u ON p.owner_id = u.id
      WHERE p.id = ?
    `, [id]);
    
    const tasks = await dbAll('SELECT * FROM tasks WHERE project_id = ?', [id]);
    project.tasks = tasks.map(t => ({
      id: t.id,
      title: t.title,
      is_completed: !!t.is_completed
    }));

    res.json(project);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error updating project.' });
  }
});

// Delete project
app.delete('/api/projects/:id', ensureAuthenticated, async (req, res) => {
  const { id } = req.params;
  try {
    const existing = await dbGet('SELECT id FROM projects WHERE id = ?', [id]);
    if (!existing) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    
    // SQLite cascades because foreign key is ON DELETE CASCADE
    await dbRun('DELETE FROM projects WHERE id = ?', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error deleting project.' });
  }
});

// Add a subtask to a project
app.post('/api/projects/:id/tasks', ensureAuthenticated, async (req, res) => {
  const { id } = req.params;
  const { title } = req.body;
  if (!title) {
    return res.status(400).json({ error: 'Task title is required.' });
  }

  try {
    const project = await dbGet('SELECT id FROM projects WHERE id = ?', [id]);
    if (!project) {
      return res.status(404).json({ error: 'Project not found.' });
    }

    const result = await dbRun('INSERT INTO tasks (project_id, title, is_completed) VALUES (?, ?, 0)', [id, title]);
    res.status(210).json({
      id: result.lastID,
      project_id: parseInt(id),
      title,
      is_completed: false
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error adding task.' });
  }
});

// Update a task status
app.put('/api/tasks/:id', ensureAuthenticated, async (req, res) => {
  const { id } = req.params;
  const { is_completed, title } = req.body;

  try {
    const task = await dbGet('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!task) {
      return res.status(404).json({ error: 'Task not found.' });
    }

    const newCompleted = is_completed !== undefined ? (is_completed ? 1 : 0) : task.is_completed;
    const newTitle = title || task.title;

    await dbRun('UPDATE tasks SET is_completed = ?, title = ? WHERE id = ?', [newCompleted, newTitle, id]);
    
    res.json({
      id: parseInt(id),
      project_id: task.project_id,
      title: newTitle,
      is_completed: !!newCompleted
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error updating task.' });
  }
});

// Delete a task
app.delete('/api/tasks/:id', ensureAuthenticated, async (req, res) => {
  const { id } = req.params;
  try {
    const task = await dbGet('SELECT id FROM tasks WHERE id = ?', [id]);
    if (!task) {
      return res.status(404).json({ error: 'Task not found.' });
    }
    await dbRun('DELETE FROM tasks WHERE id = ?', [id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error deleting task.' });
  }
});

// Get team members (list of users)
app.get('/api/members', ensureAuthenticated, async (req, res) => {
  try {
    const users = await dbAll('SELECT id, email, display_name, avatar_url FROM users ORDER BY display_name ASC');
    res.json(users);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Database error fetching team members.' });
  }
});


// ----------------------------------------------------
// STATIC ASSETS AND FRONTEND ROUTING
// ----------------------------------------------------

// Serve logo from project root
app.get('/logo.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'logo.png'));
});

// Serve the SimpleWebAuthn browser bundle from node_modules so that the app is self-contained without internet/CDN
app.get('/js/simplewebauthn-browser.js', (req, res) => {
  const bundlePath = path.join(__dirname, 'node_modules', '@simplewebauthn', 'browser', 'dist', 'bundle', 'index.umd.min.js');
  if (fs.existsSync(bundlePath)) {
    res.setHeader('Content-Type', 'application/javascript');
    res.sendFile(bundlePath);
  } else {
    // Fail-safe: Redirect to UNPKG CDN if node_modules bundle isn't compiled or available locally (e.g. running outside Docker without dev dependencies)
    res.redirect('https://unpkg.com/@simplewebauthn/browser/dist/bundle/index.umd.min.js');
  }
});

// Serve frontend assets
app.use(express.static(path.join(__dirname, 'public')));

// Catch-all route to serve the SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start Server
app.listen(PORT, () => {
  console.log(`CoreIT AI Project Tracker running at: ${appUrl}`);
});
