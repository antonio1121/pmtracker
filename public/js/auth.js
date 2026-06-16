// Global Authentication State
window.currentUser = null;

// DOM Elements
const loginScreen = document.getElementById('login-screen');
const appScreen = document.getElementById('app-screen');
const authAlert = document.getElementById('auth-alert');
const loginForm = document.getElementById('login-form');
const passkeyLoginBtn = document.getElementById('passkey-login-btn');

// Check browser WebAuthn support
document.addEventListener('DOMContentLoaded', () => {
  if (typeof SimpleWebAuthnBrowser === 'undefined' || !SimpleWebAuthnBrowser.browserSupportsWebAuthn()) {
    console.warn('WebAuthn (Passkeys) is not supported in this browser/context.');
    if (passkeyLoginBtn) {
      passkeyLoginBtn.disabled = true;
      passkeyLoginBtn.title = 'Passkeys require HTTPS and modern browser support.';
      passkeyLoginBtn.style.opacity = '0.5';
    }
  }
  
  checkAuthStatus();
});

// Display alert banners
function showAuthAlert(message, type = 'error') {
  authAlert.textContent = message;
  authAlert.className = `alert-banner ${type}`;
  authAlert.classList.remove('hidden');
  setTimeout(() => {
    authAlert.classList.add('hidden');
  }, 6000);
}

// Check if user has an active session on page load
async function checkAuthStatus() {
  try {
    const response = await fetch('/auth/status');
    const data = await response.json();
    if (data.authenticated) {
      handleSuccessfulLogin(data.user);
    } else {
      showLoginScreen();
    }
  } catch (err) {
    console.error('Error checking auth status:', err);
    showLoginScreen();
  }
}

// Show the login screen and reset forms
function showLoginScreen() {
  window.currentUser = null;
  appScreen.classList.add('hidden');
  loginScreen.classList.remove('hidden');
}

// UI Transition on Successful Authentication
function handleSuccessfulLogin(user) {
  window.currentUser = user;
  
  // Set User Profile UI Elements
  document.getElementById('user-name').textContent = user.display_name;
  document.getElementById('user-email').textContent = user.email;
  document.getElementById('user-avatar').src = user.avatar_url;
  
  document.getElementById('settings-display-name').textContent = user.display_name;
  document.getElementById('settings-email').textContent = user.email;
  document.getElementById('settings-avatar').src = user.avatar_url;

  // Transition Screens
  loginScreen.classList.add('hidden');
  appScreen.classList.remove('hidden');
  
  // Initialize app.js data load
  if (window.initializeDashboard) {
    window.initializeDashboard();
  }
}

// ----------------------------------------------------
// FORM SUBMISSION HANDLERS
// ----------------------------------------------------

// Handle local password login
async function handleLoginSubmit(event) {
  event.preventDefault();
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;

  try {
    const response = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    
    const data = await response.json();
    if (response.ok && data.success) {
      handleSuccessfulLogin(data.user);
    } else {
      showAuthAlert(data.error || 'Login failed.');
    }
  } catch (err) {
    console.error(err);
    showAuthAlert('A network error occurred. Please try again.');
  }
}

// Handle Logout
async function handleLogout() {
  try {
    const response = await fetch('/auth/logout', { method: 'POST' });
    const data = await response.json();
    if (data.success) {
      showLoginScreen();
    }
  } catch (err) {
    console.error('Error logging out:', err);
  }
}

// ----------------------------------------------------
// PASSKEY (WEBAUTHN) HANDLERS
// ----------------------------------------------------

// Login via Passkey
async function triggerPasskeyLogin() {
  // Try to grab email from form if user entered it (optional, allows autofill/cred selection)
  const emailInput = document.getElementById('login-email').value;

  try {
    // 1. Fetch authentication options
    const optionsResp = await fetch('/auth/passkey/login-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailInput || null })
    });
    
    if (!optionsResp.ok) {
      const errData = await optionsResp.json();
      throw new Error(errData.error || 'Failed to fetch passkey options.');
    }

    const options = await optionsResp.json();

    // 2. Start biometric / hardware authenticator prompts
    let assertResp;
    try {
      assertResp = await SimpleWebAuthnBrowser.startAuthentication(options);
    } catch (browserErr) {
      console.warn('WebAuthn prompt dismissed or failed:', browserErr);
      return; // Do not alert since user likely clicked cancel
    }

    // 3. Send response back to server for verification
    const verifyResp = await fetch('/auth/passkey/login-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(assertResp)
    });

    const verificationResult = await verifyResp.json();

    if (verificationResult.verified) {
      handleSuccessfulLogin(verificationResult.user);
    } else {
      showAuthAlert(verificationResult.error || 'Passkey authentication failed.');
    }
  } catch (err) {
    console.error(err);
    showAuthAlert(err.message || 'Passkey login failed.');
  }
}

// Register a new Passkey from Settings
async function registerNewPasskey() {
  const alertEl = document.getElementById('passkey-alert');
  
  const showSettingsAlert = (msg, type = 'error') => {
    alertEl.textContent = msg;
    alertEl.className = `alert-banner ${type}`;
    alertEl.classList.remove('hidden');
    setTimeout(() => alertEl.classList.add('hidden'), 5000);
  };

  try {
    // 1. Fetch registration options
    const optionsResp = await fetch('/auth/passkey/register-options', { method: 'POST' });
    if (!optionsResp.ok) {
      const errData = await optionsResp.json();
      throw new Error(errData.error || 'Failed to retrieve passkey registration options.');
    }

    const options = await optionsResp.json();

    // 2. Start browser credentials creation prompt (TouchID/FaceID/etc.)
    let regResp;
    try {
      regResp = await SimpleWebAuthnBrowser.startRegistration(options);
    } catch (browserErr) {
      console.warn('Passkey browser prompt cancelled:', browserErr);
      return;
    }

    // 3. Submit credentials to server for validation and storage
    const verifyResp = await fetch('/auth/passkey/register-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(regResp)
    });

    const verificationResult = await verifyResp.json();

    if (verificationResult.verified) {
      showSettingsAlert('Passkey successfully registered to this account!', 'success');
    } else {
      showSettingsAlert(verificationResult.error || 'Verification failed.');
    }
  } catch (err) {
    console.error(err);
    showSettingsAlert(err.message || 'Error registering passkey.');
  }
}
