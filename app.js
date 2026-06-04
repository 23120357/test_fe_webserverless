/**
 * =========================================================
 * CLOUD TASK MANAGER — app.js
 * Stack: Vanilla JS + Amazon Cognito Identity JS (CDN)
 * API: AWS API Gateway → Lambda → DynamoDB
 * Auth: Amazon Cognito User Pool
 *
 * Luồng xác thực:
 *   1. Đăng ký (signUp) → Cognito gửi OTP về email
 *   2. Xác thực OTP (confirmRegistration)
 *   3. Đăng nhập (authenticateUser) → lấy JWT token
 *   4. Gọi API Gateway với Authorization: Bearer <idToken>
 * =========================================================
 */

/* =========================================================
   ⚙️  AWS CONFIGURATION — THAY CÁC GIÁ TRỊ NÀY BẰNG AWS THẬT
   ========================================================= */
const AWS_CONFIG = {
  API_BASE_URL:         'https://0r8jd0l7p6.execute-api.ap-southeast-1.amazonaws.com/prod',
  COGNITO_USER_POOL_ID: 'ap-southeast-1_oqAB2Nar9',    // e.g. ap-southeast-1_AbcDeFgHi
  COGNITO_CLIENT_ID:    '36ifq8l5p68hsf6f8j9ovtnvb3', // App client ID (no secret)
  COGNITO_REGION:       'ap-southeast-1',             // e.g. ap-southeast-1
};
/* ========================================================= */

/* =========================================================
   GLOBAL STATE
   ========================================================= */
let currentUser   = null;   // CognitoUser object
let idToken       = null;   // JWT idToken string (in-memory)
let accessToken   = null;   // JWT accessToken string
let editingTaskId = null;   // Task đang được edit
let allTasks      = [];     // Cache task list
let pendingDeleteId = null; // Task ID chờ confirm xóa

// Trạng thái đăng ký / xác thực
let pendingRegUsername = '';  // Username đang chờ verify OTP
let pendingRegEmail    = '';  // Email hiển thị trên màn verify
let resendTimer        = null; // setInterval cho countdown gửi lại OTP

/* =========================================================
   COGNITO SETUP
   ========================================================= */
const userPool = new AmazonCognitoIdentity.CognitoUserPool({
  UserPoolId: AWS_CONFIG.COGNITO_USER_POOL_ID,
  ClientId:   AWS_CONFIG.COGNITO_CLIENT_ID,
});

/* =========================================================
   DOM ELEMENT REFERENCES
   ========================================================= */
const $ = id => document.getElementById(id);

// Auth sections
const authSection      = $('auth-section');
const dashboardSection = $('dashboard-section');

// Tab buttons
const tabLogin         = $('tab-login');
const tabRegister      = $('tab-register');
const authTabs         = $('auth-tabs');

// Auth panels
const panelLogin       = $('panel-login');
const panelRegister    = $('panel-register');
const panelVerify      = $('panel-verify');

// Login form
const loginForm        = $('login-form');
const loginBtn         = $('login-btn');
const loginUsername    = $('login-username');
const loginPassword    = $('login-password');
const togglePassword   = $('toggle-password');

// Register form
const registerForm        = $('register-form');
const registerBtn         = $('register-btn');
const regEmail            = $('reg-email');
const regUsername         = $('reg-username');
const regPassword         = $('reg-password');
const regConfirmPassword  = $('reg-confirm-password');
const toggleRegPassword   = $('toggle-reg-password');
const strengthFill        = $('strength-fill');
const strengthLabel       = $('strength-label');

// Verify form
const verifyForm          = $('verify-form');
const verifyBtn           = $('verify-btn');
const verifyCode          = $('verify-code');
const verifyEmailDisplay  = $('verify-email-display');
const resendCodeBtn       = $('resend-code-btn');
const resendCountdown     = $('resend-countdown');

// Cross-panel link buttons
const goToRegister     = $('go-to-register');
const goToLogin        = $('go-to-login');
const backToRegister   = $('back-to-register');

// Dashboard
const logoutBtn        = $('logout-btn');
const userDisplayName  = $('user-display-name');
const userAvatarText   = $('user-avatar-text');

// Task form
const taskForm         = $('task-form');
const taskTitleInput   = $('task-title');
const taskDescInput    = $('task-description');
const taskPriorityInput= $('task-priority');
const taskStatusInput  = $('task-status');
const taskDueDateInput = $('task-due-date');
const submitTaskBtn    = $('submit-task-btn');
const submitBtnText    = $('submit-btn-text');
const cancelEditBtn    = $('cancel-edit-btn');
const formPanelTitle   = $('form-panel-title');

// Filters & list
const filterStatus     = $('filter-status');
const filterPriority   = $('filter-priority');
const refreshBtn       = $('refresh-btn');
const taskListEl       = $('task-list');
const emptyState       = $('empty-state');
const emptyTitle       = $('empty-title');
const emptyDesc        = $('empty-desc');
const tasksCountLabel  = $('tasks-count-label');

// Misc
const loadingOverlay   = $('loading-overlay');
const confirmModal     = $('confirm-modal');
const modalCancelBtn   = $('modal-cancel-btn');
const modalConfirmBtn  = $('modal-confirm-btn');
const modalDesc        = $('modal-desc');

// Stats
const statTotal    = $('stat-total');
const statPending  = $('stat-pending');
const statProgress = $('stat-progress');
const statDone     = $('stat-done');

/* =========================================================
   TOAST NOTIFICATION SYSTEM
   ========================================================= */

/**
 * Hiển thị toast notification
 * @param {'success'|'error'|'warning'|'info'} type
 * @param {string} title
 * @param {string} [message]
 * @param {number} [duration=4000] ms
 */
function showToast(type, title, message = '', duration = 4000) {
  const icons = {
    success: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="toast-icon"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>`,
    error:   `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="toast-icon"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
    warning: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="toast-icon"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    info:    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="toast-icon"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  };

  const container = $('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    ${icons[type] || ''}
    <div class="toast-body">
      <div class="toast-title">${escapeHtml(title)}</div>
      ${message ? `<div class="toast-message">${escapeHtml(message)}</div>` : ''}
    </div>
    <button class="toast-close" aria-label="Đóng">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14">
        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
      </svg>
    </button>
  `;

  const closeToast = () => {
    toast.classList.add('toast-exit');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  };

  toast.querySelector('.toast-close').addEventListener('click', closeToast);
  container.appendChild(toast);
  if (duration > 0) setTimeout(closeToast, duration);
}

/* =========================================================
   LOADING OVERLAY
   ========================================================= */
function setLoading(show) {
  loadingOverlay.classList.toggle('hidden', !show);
}

/* =========================================================
   UTILITY FUNCTIONS
   ========================================================= */

/** Escape HTML để tránh XSS */
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Format timestamp sang dạng dễ đọc */
function formatDateTime(timestamp) {
  if (!timestamp) return '—';
  try {
    return new Date(timestamp).toLocaleString('vi-VN', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { return timestamp; }
}

/** Format ngày dueDate */
function formatDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
  } catch { return dateStr; }
}

/** Kiểm tra dueDate có quá hạn không */
function getDueDateClass(dateStr) {
  if (!dateStr) return '';
  const today = new Date(); today.setHours(0,0,0,0);
  const due   = new Date(dateStr); due.setHours(0,0,0,0);
  if (due < today) return 'due-date-overdue';
  if (due.getTime() === today.getTime()) return 'due-date-today';
  return '';
}

/** Truncate taskId dài để hiển thị */
function truncateId(id, len = 12) {
  if (!id) return '—';
  return id.length > len ? id.substring(0, len) + '…' : id;
}

/** Lấy ký tự avatar từ username/email */
function getAvatarChar(username) {
  return (username || 'U').charAt(0).toUpperCase();
}

/** Đặt loading state cho một nút */
function setBtnLoading(btn, loading) {
  const text    = btn.querySelector('.btn-text');
  const spinner = btn.querySelector('.btn-spinner');
  btn.disabled = loading;
  text?.classList.toggle('hidden', loading);
  spinner?.classList.toggle('hidden', !loading);
}

/* =========================================================
   AUTH TAB SWITCHING
   ========================================================= */

/** Hiển thị panel đăng nhập */
function showLoginPanel() {
  setActiveTab(tabLogin);
  setActivePanel(panelLogin);
  authTabs.classList.remove('hidden');
}

/** Hiển thị panel đăng ký */
function showRegisterPanel() {
  setActiveTab(tabRegister);
  setActivePanel(panelRegister);
  authTabs.classList.remove('hidden');
}

/** Hiển thị panel xác thực OTP (ẩn tabs) */
function showVerifyPanel(email) {
  verifyEmailDisplay.textContent = email || pendingRegEmail;
  authTabs.classList.add('hidden');
  [panelLogin, panelRegister].forEach(p => {
    p.classList.remove('active');
    p.style.display = 'none';
  });
  panelVerify.classList.add('active');
  panelVerify.style.display = 'block';
  verifyCode.value = '';
  verifyCode.focus();
  startResendCountdown(60);
}

function setActiveTab(tab) {
  [tabLogin, tabRegister].forEach(t => t.classList.remove('active'));
  tab.classList.add('active');
}

function setActivePanel(panel) {
  [panelLogin, panelRegister, panelVerify].forEach(p => {
    p.classList.remove('active');
    p.style.display = 'none';
  });
  panel.classList.add('active');
  panel.style.display = 'block';
}

/* =========================================================
   RESEND OTP COUNTDOWN
   ========================================================= */

/**
 * Bắt đầu đếm ngược cho nút "Gửi lại mã"
 * @param {number} seconds
 */
function startResendCountdown(seconds) {
  clearInterval(resendTimer);
  resendCodeBtn.disabled = true;
  let remaining = seconds;

  const update = () => {
    resendCountdown.textContent = `(${remaining}s)`;
    remaining--;
    if (remaining < 0) {
      clearInterval(resendTimer);
      resendCodeBtn.disabled = false;
      resendCountdown.textContent = '';
    }
  };

  update();
  resendTimer = setInterval(update, 1000);
}

/* =========================================================
   PASSWORD STRENGTH CHECKER
   ========================================================= */

/**
 * Đánh giá độ mạnh mật khẩu và cập nhật UI
 * @param {string} password
 */
function checkPasswordStrength(password) {
  const rules = {
    length:  password.length >= 8,
    upper:   /[A-Z]/.test(password),
    lower:   /[a-z]/.test(password),
    number:  /[0-9]/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };

  // Cập nhật từng rule item trong danh sách
  Object.keys(rules).forEach(key => {
    const el = $(`rule-${key}`);
    if (el) el.classList.toggle('rule-ok', rules[key]);
  });

  const passed = Object.values(rules).filter(Boolean).length;

  const levels = [
    { label: '',        cls: '',       width: '0%'  },
    { label: 'Yếu',    cls: 'weak',   width: '25%' },
    { label: 'Trung bình', cls: 'fair', width: '50%' },
    { label: 'Khá',    cls: 'good',   width: '75%' },
    { label: 'Mạnh',   cls: 'strong', width: '100%'},
  ];

  const level = password.length === 0 ? levels[0] : levels[Math.min(passed, 4)];

  strengthFill.style.width = level.width;
  strengthFill.className   = `strength-fill ${level.cls}`.trim();
  strengthLabel.textContent = level.label;
  strengthLabel.className   = `strength-label ${level.cls}`.trim();

  return rules;
}

/* =========================================================
   COGNITO AUTHENTICATION — ĐĂNG NHẬP
   ========================================================= */

/**
 * Xử lý submit form đăng nhập
 */
function handleLogin(event) {
  event.preventDefault();

  const username = loginUsername.value.trim();
  const password = loginPassword.value;

  if (!username || !password) {
    showToast('warning', 'Thiếu thông tin', 'Vui lòng nhập username và mật khẩu.');
    return;
  }

  setBtnLoading(loginBtn, true);

  const authDetails = new AmazonCognitoIdentity.AuthenticationDetails({
    Username: username,
    Password: password,
  });

  const cognitoUser = new AmazonCognitoIdentity.CognitoUser({
    Username: username,
    Pool: userPool,
  });

  // Fallback reset nút sau 15 giây
  const resetBtn = () => setBtnLoading(loginBtn, false);
  const timeout  = setTimeout(resetBtn, 15000);

  cognitoUser.authenticateUser(authDetails, {
    onSuccess(session) {
      clearTimeout(timeout);
      resetBtn();

      // Lưu token
      idToken     = session.getIdToken().getJwtToken();
      accessToken = session.getAccessToken().getJwtToken();
      currentUser = cognitoUser;

      // Lưu vào sessionStorage để khôi phục khi F5
      sessionStorage.setItem('ctm_id_token',    idToken);
      sessionStorage.setItem('ctm_access_token', accessToken);
      sessionStorage.setItem('ctm_username',     username);

      // Cập nhật UI user
      const displayName = session.getIdToken().payload.email || username;
      userDisplayName.textContent = displayName;
      userAvatarText.textContent  = getAvatarChar(displayName);

      switchToDashboard();
      showToast('success', 'Đăng nhập thành công', `Xin chào, ${displayName}!`);
      loadTasks();
    },

    onFailure(err) {
      clearTimeout(timeout);
      resetBtn();
      console.error('[Cognito] Login error:', err);

      const messages = {
        NotAuthorizedException:       'Sai username hoặc mật khẩu.',
        UserNotFoundException:         'Tài khoản không tồn tại.',
        UserNotConfirmedException:     'Tài khoản chưa được xác thực email. Hãy kiểm tra hộp thư của bạn.',
        PasswordResetRequiredException:'Bạn cần đặt lại mật khẩu trước.',
        TooManyRequestsException:      'Quá nhiều yêu cầu. Vui lòng thử lại sau ít phút.',
      };

      const msg = messages[err.code] || err.message || 'Đăng nhập thất bại.';

      // Nếu chưa xác thực → dẫn sang màn verify
      if (err.code === 'UserNotConfirmedException') {
        showToast('warning', 'Chưa xác thực', msg, 5000);
        pendingRegUsername = username;
        pendingRegEmail    = username; // fallback
        showVerifyPanel(username);
      } else {
        showToast('error', 'Đăng nhập thất bại', msg);
      }
    },

    newPasswordRequired(userAttributes) {
      clearTimeout(timeout);
      resetBtn();
      showToast('warning', 'Cần đổi mật khẩu', 'Tài khoản yêu cầu thiết lập mật khẩu mới. Vui lòng liên hệ admin.');
      console.warn('[Cognito] newPasswordRequired', userAttributes);
    },

    mfaRequired() {
      clearTimeout(timeout);
      resetBtn();
      showToast('warning', 'Xác thực 2 bước', 'MFA đang bật — chức năng này chưa được hỗ trợ trong UI này.');
    },
  });
}

/* =========================================================
   COGNITO AUTHENTICATION — ĐĂNG KÝ
   ========================================================= */

/**
 * Xử lý submit form đăng ký
 */
function handleRegister(event) {
  event.preventDefault();

  const email   = regEmail.value.trim();
  const username = regUsername.value.trim();
  const password = regPassword.value;
  const confirm  = regConfirmPassword.value;

  // Validate cơ bản
  if (!email || !username || !password || !confirm) {
    showToast('warning', 'Thiếu thông tin', 'Vui lòng điền đầy đủ tất cả các trường.');
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showToast('warning', 'Email không hợp lệ', 'Vui lòng nhập địa chỉ email đúng định dạng.');
    return;
  }

  if (password !== confirm) {
    showToast('warning', 'Mật khẩu không khớp', 'Mật khẩu xác nhận không trùng khớp. Vui lòng nhập lại.');
    return;
  }

  // Kiểm tra độ mạnh mật khẩu
  const rules = checkPasswordStrength(password);
  if (!rules.length || !rules.upper || !rules.lower || !rules.number || !rules.special) {
    showToast('warning', 'Mật khẩu quá yếu', 'Mật khẩu phải đủ điều kiện trong danh sách bên dưới.');
    return;
  }

  setBtnLoading(registerBtn, true);

  // Chuẩn bị attribute list (email bắt buộc cho Cognito)
  const attributeList = [
    new AmazonCognitoIdentity.CognitoUserAttribute({ Name: 'email', Value: email }),
  ];

  userPool.signUp(username, password, attributeList, null, (err, result) => {
    setBtnLoading(registerBtn, false);

    if (err) {
      console.error('[Cognito] SignUp error:', err);

      const messages = {
        UsernameExistsException:      'Username này đã được sử dụng. Hãy chọn username khác.',
        InvalidPasswordException:     'Mật khẩu không đáp ứng yêu cầu của Cognito User Pool.',
        InvalidParameterException:    'Thông tin đăng ký không hợp lệ: ' + (err.message || ''),
        TooManyRequestsException:     'Quá nhiều yêu cầu. Vui lòng thử lại sau.',
        LimitExceededException:       'Đã vượt giới hạn yêu cầu. Thử lại sau.',
      };

      const msg = messages[err.code] || err.message || 'Đăng ký thất bại.';
      showToast('error', 'Đăng ký thất bại', msg);
      return;
    }

    // Lưu để dùng ở bước xác thực
    pendingRegUsername = result.user.getUsername();
    pendingRegEmail    = email;

    showToast('success', 'Đăng ký thành công!',
      `Mã xác thực đã được gửi đến ${email}. Vui lòng kiểm tra hộp thư.`, 6000);

    // Chuyển sang màn nhập OTP
    showVerifyPanel(email);
  });
}

/* =========================================================
   COGNITO AUTHENTICATION — XÁC THỰC OTP
   ========================================================= */

/**
 * Xử lý submit form xác thực OTP
 */
function handleVerify(event) {
  event.preventDefault();

  const code = verifyCode.value.trim();

  if (!code || code.length < 6) {
    showToast('warning', 'Thiếu mã', 'Vui lòng nhập đủ 6 chữ số từ email.');
    verifyCode.focus();
    return;
  }

  if (!pendingRegUsername) {
    showToast('error', 'Lỗi', 'Không tìm thấy thông tin tài khoản. Vui lòng đăng ký lại.');
    showRegisterPanel();
    return;
  }

  setBtnLoading(verifyBtn, true);

  const cognitoUser = new AmazonCognitoIdentity.CognitoUser({
    Username: pendingRegUsername,
    Pool: userPool,
  });

  cognitoUser.confirmRegistration(code, true, (err, result) => {
    setBtnLoading(verifyBtn, false);

    if (err) {
      console.error('[Cognito] ConfirmRegistration error:', err);

      const messages = {
        CodeMismatchException:    'Mã xác thực không đúng. Vui lòng kiểm tra lại.',
        ExpiredCodeException:     'Mã xác thực đã hết hạn. Hãy gửi lại mã mới.',
        NotAuthorizedException:   'Tài khoản đã được xác thực rồi.',
        TooManyFailedAttemptsException: 'Quá nhiều lần thử sai. Hãy gửi lại mã.',
      };

      const msg = messages[err.code] || err.message || 'Xác thực thất bại.';
      showToast('error', 'Xác thực thất bại', msg);
      return;
    }

    // Xác thực thành công → chuyển sang đăng nhập
    clearInterval(resendTimer);
    showToast('success', 'Xác thực thành công!',
      'Tài khoản của bạn đã được kích hoạt. Hãy đăng nhập để tiếp tục.', 5000);

    // Tự điền username vào form đăng nhập
    loginUsername.value = pendingRegUsername;
    pendingRegUsername  = '';
    pendingRegEmail     = '';

    showLoginPanel();
  });
}

/**
 * Gửi lại mã OTP (resend confirmation code)
 */
function handleResendCode() {
  if (!pendingRegUsername) {
    showToast('error', 'Lỗi', 'Không tìm thấy thông tin tài khoản. Hãy đăng ký lại.');
    showRegisterPanel();
    return;
  }

  const cognitoUser = new AmazonCognitoIdentity.CognitoUser({
    Username: pendingRegUsername,
    Pool: userPool,
  });

  resendCodeBtn.disabled = true;

  cognitoUser.resendConfirmationCode((err, result) => {
    if (err) {
      console.error('[Cognito] Resend error:', err);
      showToast('error', 'Gửi lại thất bại', err.message || 'Không thể gửi lại mã.');
      resendCodeBtn.disabled = false;
    } else {
      showToast('info', 'Đã gửi lại mã', `Mã mới đã được gửi đến ${pendingRegEmail}.`);
      startResendCountdown(60);
    }
  });
}

/* =========================================================
   COGNITO AUTHENTICATION — ĐĂNG XUẤT
   ========================================================= */
function handleLogout() {
  if (currentUser) currentUser.signOut();

  idToken       = null;
  accessToken   = null;
  currentUser   = null;
  editingTaskId = null;
  allTasks      = [];

  sessionStorage.removeItem('ctm_id_token');
  sessionStorage.removeItem('ctm_access_token');
  sessionStorage.removeItem('ctm_username');

  resetTaskForm();
  switchToAuth();
  showToast('info', 'Đã đăng xuất', 'Hẹn gặp lại bạn!');
}

/* =========================================================
   SESSION RESTORE (khi F5)
   ========================================================= */
function tryRestoreSession() {
  const savedIdToken  = sessionStorage.getItem('ctm_id_token');
  const savedUsername = sessionStorage.getItem('ctm_username');
  if (!savedIdToken || !savedUsername) return;

  try {
    const payload = JSON.parse(atob(savedIdToken.split('.')[1]));
    const now     = Math.floor(Date.now() / 1000);

    if (payload.exp && payload.exp < now) {
      sessionStorage.clear();
      return;
    }

    idToken     = savedIdToken;
    accessToken = sessionStorage.getItem('ctm_access_token');

    const displayName = payload.email || savedUsername;
    userDisplayName.textContent = displayName;
    userAvatarText.textContent  = getAvatarChar(displayName);

    currentUser = new AmazonCognitoIdentity.CognitoUser({
      Username: savedUsername,
      Pool: userPool,
    });

    switchToDashboard();
    loadTasks();
  } catch (err) {
    console.warn('[Session] Không thể khôi phục:', err);
    sessionStorage.clear();
  }
}

/* =========================================================
   UI SECTION SWITCHING
   ========================================================= */
function switchToDashboard() {
  authSection.classList.add('hidden');
  dashboardSection.classList.remove('hidden');
}

function switchToAuth() {
  dashboardSection.classList.add('hidden');
  authSection.classList.remove('hidden');
  showLoginPanel();
  loginForm.reset();
}

/* =========================================================
   API CALLS — Task CRUD
   ========================================================= */

/**
 * Helper gọi API Gateway với Authorization header
 * Xử lý tự động đăng xuất khi 401/403
 */
async function apiCall(endpoint, options = {}) {
  if (!idToken) {
    showToast('error', 'Chưa đăng nhập', 'Vui lòng đăng nhập để tiếp tục.');
    throw new Error('No auth token');
  }

  const url = `${AWS_CONFIG.API_BASE_URL}${endpoint}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${idToken}`,
      ...(options.headers || {}),
    },
  });

  if (response.status === 401 || response.status === 403) {
    showToast('error', 'Phiên đăng nhập hết hạn', 'Vui lòng đăng nhập lại.', 6000);
    handleLogout();
    throw new Error(`HTTP ${response.status}: Unauthorized`);
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    throw new Error((data && data.message) || (data && data.error) || `HTTP ${response.status}`);
  }

  return data;
}

/* ----- GET /tasks ----- */
async function loadTasks() {
  setLoading(true);
  showSkeletons();

  try {
    const response = await apiCall('/tasks');
    allTasks = Array.isArray(response)
      ? response
      : (response.tasks || response.items || response.data || []);
    renderTasks();
    updateStats();
  } catch (err) {
    console.error('[API] loadTasks error:', err);
    if (!err.message.includes('Unauthorized')) {
      showToast('error', 'Lỗi tải danh sách', err.message);
    }
    showEmptyState('Không thể tải danh sách', 'Đã có lỗi xảy ra khi gọi API. Vui lòng thử lại.');
  } finally {
    setLoading(false);
  }
}

/* ----- POST /tasks ----- */
async function createTask(taskData) {
  setLoading(true);
  try {
    await apiCall('/tasks', { method: 'POST', body: JSON.stringify(taskData) });
    showToast('success', 'Tạo task thành công', `Task "${taskData.title}" đã được tạo.`);
    resetTaskForm();
    await loadTasks();
  } catch (err) {
    console.error('[API] createTask error:', err);
    if (!err.message.includes('Unauthorized')) showToast('error', 'Tạo task thất bại', err.message);
  } finally {
    setLoading(false);
  }
}

/* ----- PUT /tasks/{taskId} ----- */
async function updateTask(taskId, taskData) {
  setLoading(true);
  try {
    await apiCall(`/tasks/${encodeURIComponent(taskId)}`, { method: 'PUT', body: JSON.stringify(taskData) });
    showToast('success', 'Cập nhật thành công', `Task "${taskData.title}" đã được cập nhật.`);
    resetTaskForm();
    await loadTasks();
  } catch (err) {
    console.error('[API] updateTask error:', err);
    if (!err.message.includes('Unauthorized')) showToast('error', 'Cập nhật thất bại', err.message);
  } finally {
    setLoading(false);
  }
}

/* ----- DELETE /tasks/{taskId} ----- */
async function deleteTask(taskId) {
  setLoading(true);
  try {
    await apiCall(`/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
    showToast('success', 'Xóa thành công', 'Task đã được xóa.');
    await loadTasks();
  } catch (err) {
    console.error('[API] deleteTask error:', err);
    if (!err.message.includes('Unauthorized')) showToast('error', 'Xóa thất bại', err.message);
  } finally {
    setLoading(false);
  }
}

/* =========================================================
   TASK FORM HANDLING
   ========================================================= */
async function handleTaskSubmit(event) {
  event.preventDefault();

  const title = taskTitleInput.value.trim();
  if (!title) {
    showToast('warning', 'Thiếu tiêu đề', 'Vui lòng nhập tiêu đề cho task.');
    taskTitleInput.focus();
    return;
  }

  const taskData = {
    title:       title,
    description: taskDescInput.value.trim(),
    priority:    taskPriorityInput.value,
    dueDate:     taskDueDateInput.value || null,
    status:      taskStatusInput.value,
  };

  if (editingTaskId) {
    await updateTask(editingTaskId, taskData);
  } else {
    await createTask(taskData);
  }
}

function startEditTask(task) {
  editingTaskId = task.taskId || task.id;

  taskTitleInput.value    = task.title       || '';
  taskDescInput.value     = task.description || '';
  taskPriorityInput.value = task.priority    || 'medium';
  taskStatusInput.value   = task.status      || 'pending';
  taskDueDateInput.value  = task.dueDate     || '';

  submitBtnText.textContent = 'Cập nhật Task';
  formPanelTitle.innerHTML  = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Chỉnh Sửa Task`;
  cancelEditBtn.classList.remove('hidden');

  document.querySelector('.form-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  document.querySelectorAll('.task-card').forEach(c => c.classList.remove('editing'));
  const editCard = document.querySelector(`[data-task-id="${CSS.escape(editingTaskId)}"]`);
  if (editCard) editCard.classList.add('editing');
}

function resetTaskForm() {
  editingTaskId = null;
  taskForm.reset();

  submitBtnText.textContent = 'Tạo Task';
  formPanelTitle.innerHTML  = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="18" height="18"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg> Tạo Task Mới`;
  cancelEditBtn.classList.add('hidden');

  taskPriorityInput.value = 'medium';
  taskStatusInput.value   = 'pending';

  document.querySelectorAll('.task-card.editing').forEach(c => c.classList.remove('editing'));
}

/* =========================================================
   TASK RENDERING
   ========================================================= */
function renderTasks() {
  const statusFilter   = filterStatus.value;
  const priorityFilter = filterPriority.value;

  let filtered = allTasks.filter(task => {
    if (statusFilter   && task.status   !== statusFilter)   return false;
    if (priorityFilter && task.priority !== priorityFilter) return false;
    return true;
  });

  taskListEl.innerHTML = '';

  if (filtered.length === 0) {
    showEmptyState(
      statusFilter || priorityFilter ? 'Không tìm thấy task' : 'Chưa có task nào',
      statusFilter || priorityFilter ? 'Không có task nào phù hợp với bộ lọc.' : 'Hãy tạo task đầu tiên bằng form bên trái!'
    );
    tasksCountLabel.textContent = '0 tasks';
    return;
  }

  emptyState.classList.add('hidden');
  tasksCountLabel.textContent = `${filtered.length} task${filtered.length > 1 ? 's' : ''}${
    (statusFilter || priorityFilter) ? ` (đã lọc từ ${allTasks.length})` : ''
  }`;

  filtered.forEach((task, index) => taskListEl.appendChild(createTaskCard(task, index)));
}

function createTaskCard(task, index) {
  const taskId    = task.taskId || task.id || '';
  const title     = task.title       || 'Không có tiêu đề';
  const desc      = task.description || '';
  const priority  = task.priority    || 'medium';
  const status    = task.status      || 'pending';
  const dueDate   = task.dueDate     || '';
  const createdAt = task.createdAt   || '';
  const updatedAt = task.updatedAt   || '';

  const priorityLabels = { high: '🔴 Cao', medium: '🟡 Trung bình', low: '🟢 Thấp' };
  const statusLabels   = { pending: '⏳ Chờ xử lý', 'in-progress': '🔄 Đang làm', completed: '✅ Hoàn thành' };

  const dueDateClass = getDueDateClass(dueDate);
  const card = document.createElement('div');
  card.className = `task-card priority-${priority}`;
  card.setAttribute('data-task-id', taskId);
  card.setAttribute('role', 'listitem');
  card.style.animationDelay = `${index * 50}ms`;

  card.innerHTML = `
    <div class="task-card-header">
      <div class="task-title-row">
        <span class="task-title ${status === 'completed' ? 'completed' : ''}">${escapeHtml(title)}</span>
        <div class="task-badges">
          <span class="badge badge-priority-${priority}">${priorityLabels[priority] || priority}</span>
          <span class="badge badge-status-${status}">${statusLabels[status] || status}</span>
        </div>
      </div>
      <div class="task-actions">
        <button class="btn-task-action btn-task-edit" data-id="${escapeHtml(taskId)}" title="Chỉnh sửa" aria-label="Chỉnh sửa">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
            <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
          </svg>
        </button>
        <button class="btn-task-action btn-task-delete" data-id="${escapeHtml(taskId)}" data-title="${escapeHtml(title)}" title="Xóa" aria-label="Xóa">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="3 6 5 6 21 6"/>
            <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
          </svg>
        </button>
      </div>
    </div>
    ${desc ? `<p class="task-description">${escapeHtml(desc)}</p>` : ''}
    <div class="task-meta-grid">
      <div class="task-meta-item">
        <span class="task-meta-label">Task ID</span>
        <span class="task-meta-value task-id" title="${escapeHtml(taskId)}">${escapeHtml(truncateId(taskId))}</span>
      </div>
      <div class="task-meta-item">
        <span class="task-meta-label">Hạn chót</span>
        <span class="task-meta-value ${dueDateClass}">${dueDate ? formatDate(dueDate) : '—'}</span>
      </div>
      <div class="task-meta-item">
        <span class="task-meta-label">Tạo lúc</span>
        <span class="task-meta-value">${formatDateTime(createdAt)}</span>
      </div>
      <div class="task-meta-item">
        <span class="task-meta-label">Cập nhật</span>
        <span class="task-meta-value">${formatDateTime(updatedAt)}</span>
      </div>
    </div>
  `;

  card.querySelector('.btn-task-edit').addEventListener('click', () => {
    const taskObj = allTasks.find(t => (t.taskId || t.id) === taskId);
    if (taskObj) startEditTask(taskObj);
  });

  card.querySelector('.btn-task-delete').addEventListener('click', (e) => {
    openConfirmModal(e.currentTarget.dataset.id, e.currentTarget.dataset.title);
  });

  return card;
}

function showSkeletons(count = 3) {
  taskListEl.innerHTML = '';
  emptyState.classList.add('hidden');
  for (let i = 0; i < count; i++) {
    const skel = document.createElement('div');
    skel.className = 'skeleton-card';
    skel.innerHTML = `
      <div class="skeleton skeleton-line w-60" style="height:14px;margin-bottom:14px"></div>
      <div class="skeleton skeleton-line w-80" style="height:10px"></div>
      <div class="skeleton skeleton-line w-40" style="height:10px"></div>
    `;
    taskListEl.appendChild(skel);
  }
}

function showEmptyState(title, desc) {
  taskListEl.innerHTML   = '';
  emptyTitle.textContent = title;
  emptyDesc.textContent  = desc;
  emptyState.classList.remove('hidden');
}

/* =========================================================
   STATS UPDATE
   ========================================================= */
function updateStats() {
  animateCounter(statTotal,    allTasks.length);
  animateCounter(statPending,  allTasks.filter(t => t.status === 'pending').length);
  animateCounter(statProgress, allTasks.filter(t => t.status === 'in-progress').length);
  animateCounter(statDone,     allTasks.filter(t => t.status === 'completed').length);
}

function animateCounter(el, target) {
  const current = parseInt(el.textContent) || 0;
  if (current === target) return;
  const step = target > current ? 1 : -1;
  const steps = Math.abs(target - current);
  const delay = Math.max(300 / steps, 10);
  let val = current;
  const interval = setInterval(() => {
    val += step;
    el.textContent = val;
    if (val === target) clearInterval(interval);
  }, delay);
}

/* =========================================================
   CONFIRM DELETE MODAL
   ========================================================= */
function openConfirmModal(taskId, taskTitle) {
  pendingDeleteId = taskId;
  modalDesc.textContent = `Bạn có chắc muốn xóa task "${taskTitle}"? Hành động này không thể hoàn tác.`;
  confirmModal.classList.remove('hidden');
  modalConfirmBtn.focus();
}

function closeConfirmModal() {
  confirmModal.classList.add('hidden');
  pendingDeleteId = null;
}

/* =========================================================
   EVENT LISTENERS
   ========================================================= */

// ----- Login -----
loginForm.addEventListener('submit', handleLogin);

// ----- Register -----
registerForm.addEventListener('submit', handleRegister);

// ----- Verify OTP -----
verifyForm.addEventListener('submit', handleVerify);
resendCodeBtn.addEventListener('click', handleResendCode);

// ----- Password strength real-time -----
regPassword.addEventListener('input', () => checkPasswordStrength(regPassword.value));

// ----- Tab switching -----
tabLogin.addEventListener('click', showLoginPanel);
tabRegister.addEventListener('click', showRegisterPanel);

// ----- Cross-panel link buttons -----
goToRegister.addEventListener('click', showRegisterPanel);
goToLogin.addEventListener('click', showLoginPanel);
backToRegister.addEventListener('click', () => {
  clearInterval(resendTimer);
  showRegisterPanel();
});

// ----- Password toggles -----
togglePassword.addEventListener('click', () => {
  const hidden = loginPassword.type === 'password';
  loginPassword.type = hidden ? 'text' : 'password';
  togglePassword.querySelector('svg').innerHTML = hidden
    ? `<line x1="1" y1="1" x2="23" y2="23"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><path d="M6.24 6.24A18.5 18.5 0 011 12s4 8 11 8a9.12 9.12 0 005.76-2.24"/>`
    : `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`;
});

toggleRegPassword.addEventListener('click', () => {
  const hidden = regPassword.type === 'password';
  regPassword.type = hidden ? 'text' : 'password';
  toggleRegPassword.querySelector('svg').innerHTML = hidden
    ? `<line x1="1" y1="1" x2="23" y2="23"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><path d="M6.24 6.24A18.5 18.5 0 011 12s4 8 11 8a9.12 9.12 0 005.76-2.24"/>`
    : `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`;
});

// ----- OTP: chỉ cho nhập số -----
verifyCode.addEventListener('input', () => {
  verifyCode.value = verifyCode.value.replace(/\D/g, '').slice(0, 6);
});

// ----- Logout -----
logoutBtn.addEventListener('click', handleLogout);

// ----- Task form -----
taskForm.addEventListener('submit', handleTaskSubmit);
cancelEditBtn.addEventListener('click', resetTaskForm);

// ----- Filters -----
filterStatus.addEventListener('change', renderTasks);
filterPriority.addEventListener('change', renderTasks);

refreshBtn.addEventListener('click', () => {
  refreshBtn.style.transform = 'rotate(360deg)';
  refreshBtn.style.transition = 'transform 0.5s ease';
  setTimeout(() => { refreshBtn.style.transform = ''; refreshBtn.style.transition = ''; }, 500);
  loadTasks();
});

// ----- Confirm modal -----
modalCancelBtn.addEventListener('click', closeConfirmModal);
modalConfirmBtn.addEventListener('click', async () => {
  if (!pendingDeleteId) return;
  const id = pendingDeleteId;
  closeConfirmModal();
  await deleteTask(id);
});
confirmModal.addEventListener('click', e => { if (e.target === confirmModal) closeConfirmModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !confirmModal.classList.contains('hidden')) closeConfirmModal();
});

/* =========================================================
   APP INITIALIZATION
   ========================================================= */
(function init() {
  console.log('[CloudTaskManager] Initializing...');

  // Khởi tạo panels: chỉ login hiển thị
  setActivePanel(panelLogin);

  // Thử khôi phục session từ sessionStorage
  tryRestoreSession();

  // Nếu không có session → ở lại màn auth
  if (!idToken) {
    authSection.classList.remove('hidden');
    dashboardSection.classList.add('hidden');
  }

  console.log('[CloudTaskManager] Ready. Version: 2.0 (with Registration)');
})();
