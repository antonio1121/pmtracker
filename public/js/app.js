// Global App State
let projects = [];
let members = [];
let activeView = 'dashboard';

// DOM Elements
const viewTitle = document.getElementById('view-title');
const projectModal = document.getElementById('project-modal');
const modalProjectTitle = document.getElementById('modal-project-title');
const modalProjectId = document.getElementById('modal-project-id');
const projectForm = document.getElementById('project-form');
const subtasksSection = document.getElementById('subtasks-section');
const subtasksList = document.getElementById('subtasks-list');
const newTaskTitle = document.getElementById('new-task-title');

// Initialize the dashboard data
window.initializeDashboard = async function() {
  try {
    await fetchMembers();
    await fetchProjects();
    renderAll();
  } catch (err) {
    console.error('Error initializing dashboard data:', err);
  }
};

// ----------------------------------------------------
// REST API INTEGRATIONS
// ----------------------------------------------------

async function fetchProjects() {
  const resp = await fetch('/api/projects');
  if (resp.ok) {
    projects = await resp.json();
  }
}

async function fetchMembers() {
  const resp = await fetch('/api/members');
  if (resp.ok) {
    members = await resp.json();
    populateOwnerDropdown();
  }
}

// Populate the owner dropdown in the modal
function populateOwnerDropdown() {
  const ownerSelect = document.getElementById('proj-owner');
  if (ownerSelect) {
    ownerSelect.innerHTML = members
      .map(m => `<option value="${m.id}">${escapeHTML(m.display_name)}</option>`)
      .join('');
  }
}

// ----------------------------------------------------
// VIEW ROUTER
// ----------------------------------------------------

function switchView(viewName) {
  activeView = viewName;
  
  // Update view navigation sidebar active state
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.classList.remove('active');
  });
  const activeBtn = document.getElementById(`nav-${viewName}`);
  if (activeBtn) activeBtn.classList.add('active');

  // Show/Hide views
  document.querySelectorAll('.app-view').forEach(view => {
    view.classList.add('hidden');
  });
  const targetView = document.getElementById(`view-${viewName}`);
  if (targetView) targetView.classList.remove('hidden');

  // Update Page Header Title
  const titleMap = {
    'dashboard': 'Dashboard Overview',
    'board': 'Kanban Project Board',
    'list': 'Projects Directory',
    'settings': 'Security & Access'
  };
  viewTitle.textContent = titleMap[viewName] || 'Dashboard';
  
  // Re-render
  renderAll();
}

// ----------------------------------------------------
// UI RENDERING
// ----------------------------------------------------

function renderAll() {
  if (activeView === 'dashboard') {
    renderDashboardStats();
    renderDashboardCharts();
    renderRecentActivity();
  } else if (activeView === 'board') {
    renderKanbanBoard();
  } else if (activeView === 'list') {
    renderProjectsList(projects);
    renderKanbanBoard();
  }
}

// A. Dashboard stats rendering
function renderDashboardStats() {
  const total = projects.length;
  const inProgress = projects.filter(p => p.status === 'in_progress').length;
  const completed = projects.filter(p => p.status === 'completed').length;
  
  // Calculate tasks completion rate
  let totalTasks = 0;
  let completedTasks = 0;
  
  projects.forEach(p => {
    if (p.tasks && p.tasks.length > 0) {
      totalTasks += p.tasks.length;
      completedTasks += p.tasks.filter(t => t.is_completed).length;
    }
  });

  const taskRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  document.getElementById('stat-total').textContent = total;
  document.getElementById('stat-in-progress').textContent = inProgress;
  document.getElementById('stat-completed').textContent = completed;
  document.getElementById('stat-tasks').textContent = `${taskRate}%`;
}

// B. Render Dynamic SVG Donut Chart
function renderDashboardCharts() {
  const svg = document.getElementById('svg-donut');
  const totalLabel = document.getElementById('donut-total');
  const legendContainer = document.getElementById('donut-legend');
  
  if (!svg || !totalLabel || !legendContainer) return;

  const total = projects.length;
  totalLabel.textContent = total;

  // Clear previous segments (keep base circle)
  const segments = svg.querySelectorAll('.donut-segment');
  segments.forEach(s => s.remove());

  if (total === 0) {
    legendContainer.innerHTML = '<p class="text-muted">No project data available.</p>';
    return;
  }

  // Count projects by status
  const counts = {
    backlog: projects.filter(p => p.status === 'backlog').length,
    planning: projects.filter(p => p.status === 'planning').length,
    in_progress: projects.filter(p => p.status === 'in_progress').length,
    review: projects.filter(p => p.status === 'review').length,
    completed: projects.filter(p => p.status === 'completed').length
  };

  const statusColors = {
    backlog: 'var(--accent-danger)',
    planning: 'var(--accent-planning)',
    in_progress: 'var(--accent-warning)',
    review: 'var(--accent-primary)',
    completed: 'var(--accent-success)'
  };

  const statusLabels = {
    backlog: 'Backlog',
    planning: 'Planning',
    in_progress: 'In Progress',
    review: 'In Review',
    completed: 'Completed'
  };

  // Donut values: r=70, Circumference ≈ 440
  const circumference = 2 * Math.PI * 70;
  let offset = 0;
  let legendHtml = '';

  Object.keys(counts).forEach(status => {
    const count = counts[status];
    const percentage = count / total;
    const segmentLength = percentage * circumference;

    if (count > 0) {
      // Create SVG segment circle
      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', '100');
      circle.setAttribute('cy', '100');
      circle.setAttribute('r', '70');
      circle.setAttribute('class', 'donut-segment');
      circle.setAttribute('stroke', statusColors[status]);
      circle.setAttribute('stroke-dasharray', `${segmentLength} ${circumference}`);
      // Shift segment based on current offset
      circle.setAttribute('stroke-dashoffset', -offset);
      svg.appendChild(circle);

      offset += segmentLength;
    }

    // Add legend row
    legendHtml += `
      <div class="legend-item">
        <div class="legend-color" style="background-color: ${statusColors[status]};"></div>
        <span>${statusLabels[status]}: <strong>${count}</strong> (${Math.round(percentage * 100)}%)</span>
      </div>
    `;
  });

  legendContainer.innerHTML = legendHtml;
}

// C. Render Recent Activity Feed
function renderRecentActivity() {
  const container = document.getElementById('activity-feed');
  if (!container) return;

  // Generate activities based on real project data for visual dynamic feed
  const activities = [];
  
  projects.slice(0, 5).forEach((p, index) => {
    const dateStr = new Date(p.created_at || Date.now()).toLocaleDateString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
    
    let actionText = '';
    let markerClass = '';

    if (p.status === 'completed') {
      actionText = `<strong>${escapeHTML(p.owner_name || 'Team')}</strong> marked project <span class="table-title" onclick="openEditProjectModal(${p.id})">${escapeHTML(p.title)}</span> as Completed.`;
      markerClass = 'completed';
    } else if (p.status === 'in_progress') {
      actionText = `<strong>${escapeHTML(p.owner_name || 'Team')}</strong> is actively developing <span class="table-title" onclick="openEditProjectModal(${p.id})">${escapeHTML(p.title)}</span> in ${escapeHTML(p.department)}.`;
      markerClass = 'in_progress';
    } else {
      actionText = `Project <span class="table-title" onclick="openEditProjectModal(${p.id})">${escapeHTML(p.title)}</span> was queued under ${escapeHTML(p.status)} stage.`;
      markerClass = p.status;
    }

    activities.push({
      text: actionText,
      time: dateStr,
      marker: markerClass
    });
  });

  if (activities.length === 0) {
    container.innerHTML = '<p class="text-muted">No recent activities logged.</p>';
    return;
  }

  container.innerHTML = activities.map(act => `
    <div class="activity-item">
      <div class="activity-marker ${act.marker}"></div>
      <div class="activity-content">
        <p>${act.text}</p>
        <span class="activity-time">${act.time}</span>
      </div>
    </div>
  `).join('');
}

// D. Render Kanban Board Cards
function renderKanbanBoard() {
  const columns = {
    backlog: document.querySelector('#col-backlog .card-list'),
    planning: document.querySelector('#col-planning .card-list'),
    in_progress: document.querySelector('#col-in_progress .card-list'),
    review: document.querySelector('#col-review .card-list'),
    completed: document.querySelector('#col-completed .card-list')
  };

  // Clear all columns
  Object.values(columns).forEach(col => {
    if (col) col.innerHTML = '';
  });

  // Sort projects into columns
  projects.forEach(p => {
    const colList = columns[p.status];
    if (!colList) return;

    // Calculate subtask progress
    let taskProgress = 0;
    if (p.tasks && p.tasks.length > 0) {
      const completedCount = p.tasks.filter(t => t.is_completed).length;
      taskProgress = Math.round((completedCount / p.tasks.length) * 100);
    }

    const card = document.createElement('div');
    card.className = 'kanban-card';
    card.dataset.projectId = p.id;
    card.draggable = true;
    card.addEventListener('dragstart', (e) => handleDragStart(e, p.id));
    card.addEventListener('dragend', () => card.classList.remove('dragging'));

    // Build inline task list HTML
    const tasksHtml = (p.tasks || []).map(task => `
      <li class="card-task-item ${task.is_completed ? 'completed' : ''}" data-task-id="${task.id}">
        <input
          type="checkbox"
          class="card-task-checkbox"
          ${task.is_completed ? 'checked' : ''}
          onchange="toggleSubtask(${task.id}, ${p.id}, this.checked)"
          onclick="event.stopPropagation()"
        >
        <span class="card-task-label">${escapeHTML(task.title)}</span>
        <button
          class="card-task-delete"
          onclick="event.stopPropagation(); deleteSubtask(${task.id}, ${p.id})"
          title="Delete task"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </li>
    `).join('');

    card.innerHTML = `
      <div class="card-header-row">
        <span class="card-tag ${p.priority}">${p.priority}</span>
        <button class="card-edit-btn" onclick="openEditProjectModal(${p.id})" title="Edit project details">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7m-5-12 5 5L9 22H4v-5z"/></svg>
        </button>
      </div>

      <h3 class="card-title">${escapeHTML(p.title)}</h3>

      ${p.tasks && p.tasks.length > 0 ? `
        <div class="card-progress-container">
          <div class="card-progress-info">
            <span>${p.tasks.filter(t => t.is_completed).length}/${p.tasks.length} tasks</span>
            <span>${taskProgress}%</span>
          </div>
          <div class="card-progress-bar">
            <div class="card-progress-fill" style="width: ${taskProgress}%"></div>
          </div>
        </div>
      ` : ''}

      <ul class="card-tasks-list">
        ${tasksHtml}
      </ul>

      <div class="card-add-task-row">
        <input
          type="text"
          class="card-add-task-input"
          placeholder="+ Add a task..."
          data-project-id="${p.id}"
          onclick="event.stopPropagation()"
          onkeydown="handleCardAddTask(event, ${p.id})"
        >
      </div>

      <div class="card-meta">
        <span class="card-dept">${escapeHTML(p.department)}</span>
        <img class="card-owner-avatar" src="${p.owner_avatar || 'https://api.dicebear.com/7.x/adventurer/svg?seed=placeholder'}" title="${escapeHTML(p.owner_name || '')}" alt="Owner">
      </div>
    `;

    colList.appendChild(card);
  });

  // Update counts in headers
  Object.keys(columns).forEach(status => {
    const countBadge = document.querySelector(`#col-${status} .column-header .count`);
    if (countBadge) {
      countBadge.textContent = projects.filter(p => p.status === status).length;
    }
  });
}

// E. Render Projects Table rows
function renderProjectsList(projectList) {
  const tbody = document.getElementById('projects-table-body');
  if (!tbody) return;

  if (projectList.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align: center;" class="text-muted">No projects match the search filter parameters.</td></tr>';
    return;
  }

  tbody.innerHTML = projectList.map(p => {
    // Calculate subtask completion progress
    let taskStr = '-';
    let progressPercent = 0;
    if (p.tasks && p.tasks.length > 0) {
      const completed = p.tasks.filter(t => t.is_completed).length;
      progressPercent = Math.round((completed / p.tasks.length) * 100);
      taskStr = `
        <div class="table-progress-wrapper">
          <span>${completed}/${p.tasks.length}</span>
          <div class="table-progress-bar">
            <div class="table-progress-fill" style="width: ${progressPercent}%"></div>
          </div>
        </div>
      `;
    }

    const dueStr = p.due_date ? new Date(p.due_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'No Limit';

    return `
      <tr>
        <td>
          <div class="table-title" onclick="openEditProjectModal(${p.id})">${escapeHTML(p.title)}</div>
          <div class="table-desc" title="${escapeHTML(p.description)}">${escapeHTML(p.description || 'No description.')}</div>
        </td>
        <td><span class="text-secondary">${escapeHTML(p.department)}</span></td>
        <td><span class="badge ${p.status}">${p.status.replace('_', ' ')}</span></td>
        <td><span class="badge ${p.priority}">${p.priority}</span></td>
        <td>${taskStr}</td>
        <td>
          <div class="table-owner">
            <img class="table-avatar" src="${p.owner_avatar || 'https://api.dicebear.com/7.x/adventurer/svg?seed=placeholder'}" alt="Avatar">
            <span>${escapeHTML(p.owner_name)}</span>
          </div>
        </td>
        <td><span class="text-secondary">${dueStr}</span></td>
        <td>
          <div class="table-actions">
            <button class="action-btn" onclick="openEditProjectModal(${p.id})" title="Edit Details">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="btn-icon">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7m-5-12 5 5L9 22H4v-5z"/>
              </svg>
            </button>
            <button class="action-btn delete" onclick="deleteProject(${p.id})" title="Delete Project">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="btn-icon">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ----------------------------------------------------
// SEARCH & FILTERS
// ----------------------------------------------------

function filterProjects() {
  const query = document.getElementById('project-search').value.toLowerCase().trim();
  const dept = document.getElementById('filter-department').value;
  const priority = document.getElementById('filter-priority').value;

  const filtered = projects.filter(p => {
    const matchesSearch = p.title.toLowerCase().includes(query) || 
                          p.description.toLowerCase().includes(query) ||
                          p.department.toLowerCase().includes(query);
                          
    const matchesDept = dept === 'all' || p.department === dept;
    const matchesPriority = priority === 'all' || p.priority === priority;

    return matchesSearch && matchesDept && matchesPriority;
  });

  renderProjectsList(filtered);
}

// ----------------------------------------------------
// MODAL DIALOG CONTROLS
// ----------------------------------------------------

function openNewProjectModal() {
  modalProjectTitle.textContent = 'Create New Project';
  modalProjectId.value = '';
  projectForm.reset();
  
  // Default values
  document.getElementById('proj-status').value = 'backlog';
  document.getElementById('proj-priority').value = 'medium';
  document.getElementById('proj-dept').value = 'Engineering';
  
  // Set current user as default owner
  if (window.currentUser) {
    document.getElementById('proj-owner').value = window.currentUser.id;
  }

  subtasksSection.classList.add('hidden');
  projectModal.classList.remove('hidden');
}

function openEditProjectModal(projectId) {
  const project = projects.find(p => p.id === projectId);
  if (!project) return;

  modalProjectTitle.textContent = 'Edit Project Details';
  modalProjectId.value = project.id;
  
  // Populate form
  document.getElementById('proj-title').value = project.title;
  document.getElementById('proj-desc').value = project.description || '';
  document.getElementById('proj-status').value = project.status;
  document.getElementById('proj-priority').value = project.priority;
  document.getElementById('proj-dept').value = project.department;
  document.getElementById('proj-owner').value = project.owner_id;
  document.getElementById('proj-due').value = project.due_date || '';

  // Show and Render checklist subtasks
  renderModalChecklist(project);
  subtasksSection.classList.remove('hidden');
  projectModal.classList.remove('hidden');
}

function closeProjectModal() {
  projectModal.classList.add('hidden');
}

function handleModalOverlayClick(event) {
  if (event.target === projectModal) {
    closeProjectModal();
  }
}

// ----------------------------------------------------
// PROJECT SAVE / DELETE HANDLERS
// ----------------------------------------------------

async function saveProject(event) {
  event.preventDefault();

  const id = modalProjectId.value;
  const payload = {
    title: document.getElementById('proj-title').value,
    description: document.getElementById('proj-desc').value,
    status: document.getElementById('proj-status').value,
    priority: document.getElementById('proj-priority').value,
    owner_id: parseInt(document.getElementById('proj-owner').value),
    department: document.getElementById('proj-dept').value,
    due_date: document.getElementById('proj-due').value || null
  };

  const isNew = !id;
  const url = isNew ? '/api/projects' : `/api/projects/${id}`;
  const method = isNew ? 'POST' : 'PUT';

  try {
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (response.ok) {
      await fetchProjects();
      renderAll();
      closeProjectModal();
    } else {
      const err = await response.json();
      alert(err.error || 'Failed to save project.');
    }
  } catch (err) {
    console.error('Error saving project:', err);
  }
}

async function deleteProject(projectId) {
  if (!confirm('Are you sure you want to permanently delete this project? This cannot be undone.')) {
    return;
  }

  try {
    const response = await fetch(`/api/projects/${projectId}`, { method: 'DELETE' });
    if (response.ok) {
      await fetchProjects();
      renderAll();
    } else {
      alert('Failed to delete project.');
    }
  } catch (err) {
    console.error('Error deleting project:', err);
  }
}

// ----------------------------------------------------
// SUBTASK CHECKLIST HANDLERS
// ----------------------------------------------------

function renderModalChecklist(project) {
  const listEl = document.getElementById('subtasks-list');
  const fillBar = document.getElementById('modal-task-progress');
  const percentLabel = document.getElementById('modal-task-percent');
  
  if (!listEl || !fillBar || !percentLabel) return;
  listEl.innerHTML = '';

  const tasks = project.tasks || [];
  const total = tasks.length;
  const completed = tasks.filter(t => t.is_completed).length;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;

  fillBar.style.width = `${percentage}%`;
  percentLabel.textContent = `${percentage}% Completed (${completed}/${total})`;

  if (total === 0) {
    listEl.innerHTML = '<li class="text-muted" style="font-size: 0.8125rem;">No subtasks created yet. Add one below to start.</li>';
    return;
  }

  listEl.innerHTML = tasks.map(task => `
    <li class="subtask-item ${task.is_completed ? 'completed' : ''}">
      <input type="checkbox" ${task.is_completed ? 'checked' : ''} onchange="toggleSubtask(${task.id}, ${project.id}, this.checked)">
      <span>${escapeHTML(task.title)}</span>
      <button class="action-btn delete" onclick="deleteSubtask(${task.id}, ${project.id})" title="Delete subtask">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="btn-icon">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
      </button>
    </li>
  `).join('');
}

async function addNewSubtask() {
  const projectId = parseInt(modalProjectId.value);
  const title = newTaskTitle.value.trim();
  
  if (!title) return;

  try {
    const response = await fetch(`/api/projects/${projectId}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    });

    if (response.ok) {
      newTaskTitle.value = '';
      await fetchProjects();
      
      // Update modal and background renders
      const updatedProject = projects.find(p => p.id === projectId);
      renderModalChecklist(updatedProject);
      renderAll();
    }
  } catch (err) {
    console.error('Error adding subtask:', err);
  }
}

async function toggleSubtask(taskId, projectId, isChecked) {
  // Optimistic update: change local state and re-render immediately
  const project = projects.find(p => p.id === projectId);
  if (project) {
    const task = project.tasks.find(t => t.id === taskId);
    if (task) task.is_completed = isChecked;
  }
  renderAll();
  const updatedProject = projects.find(p => p.id === projectId);
  if (updatedProject) renderModalChecklist(updatedProject);

  try {
    const response = await fetch(`/api/tasks/${taskId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_completed: isChecked })
    });

    if (!response.ok) {
      // Revert on failure
      await fetchProjects();
      renderAll();
    }
  } catch (err) {
    console.error('Error toggling subtask:', err);
    await fetchProjects();
    renderAll();
  }
}

async function deleteSubtask(taskId, projectId) {
  try {
    const response = await fetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
    if (response.ok) {
      await fetchProjects();
      const updatedProject = projects.find(p => p.id === projectId);
      renderModalChecklist(updatedProject);
      renderAll();
    }
  } catch (err) {
    console.error('Error deleting subtask:', err);
  }
}

// ----------------------------------------------------
// DRAG AND DROP
// ----------------------------------------------------

function handleDragStart(event, projectId) {
  event.dataTransfer.setData('text/plain', String(projectId));
  event.dataTransfer.effectAllowed = 'move';
  event.currentTarget.classList.add('dragging');
}

function handleDragOver(event) {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  event.currentTarget.closest('.kanban-column').classList.add('drag-over');
}

function handleDragLeave(event) {
  if (!event.currentTarget.contains(event.relatedTarget)) {
    event.currentTarget.closest('.kanban-column').classList.remove('drag-over');
  }
}

async function handleDrop(event, newStatus) {
  event.preventDefault();
  event.currentTarget.closest('.kanban-column').classList.remove('drag-over');

  const projectId = parseInt(event.dataTransfer.getData('text/plain'));
  const project = projects.find(p => p.id === projectId);
  if (!project || project.status === newStatus) return;

  const prevStatus = project.status;
  project.status = newStatus;
  renderAll();

  try {
    const response = await fetch(`/api/projects/${projectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: project.title,
        description: project.description || '',
        status: newStatus,
        priority: project.priority,
        owner_id: project.owner_id,
        department: project.department,
        due_date: project.due_date || null
      })
    });

    if (response.ok) {
      await fetchProjects();
      renderAll();
    } else {
      project.status = prevStatus;
      renderAll();
    }
  } catch (err) {
    console.error('Error moving project:', err);
    project.status = prevStatus;
    renderAll();
  }
}

async function handleCardAddTask(event, projectId) {
  if (event.key !== 'Enter') return;
  const input = event.target;
  const title = input.value.trim();
  if (!title) return;

  try {
    const response = await fetch(`/api/projects/${projectId}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    });

    if (response.ok) {
      input.value = '';
      await fetchProjects();
      renderAll();
    }
  } catch (err) {
    console.error('Error adding task from card:', err);
  }
}

// ----------------------------------------------------
// UTILITY HELPERS
// ----------------------------------------------------

function escapeHTML(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
