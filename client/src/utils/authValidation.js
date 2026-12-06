const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function validateFullName(fullName) {
  const trimmed = typeof fullName === 'string' ? fullName.trim() : '';
  if (!trimmed) return 'Full name is required.';
  if (trimmed.length < 2) return 'Full name must be at least 2 characters long.';
  if (trimmed.length > 100) return 'Full name must not exceed 100 characters.';
  return '';
}

export function validateEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return 'Email is required.';
  if (normalized.length > 254) return 'Email must not exceed 254 characters.';
  if (!EMAIL_REGEX.test(normalized)) return 'Please provide a valid email address.';
  return '';
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    return 'Password is required.';
  }
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (password.length > 128) return 'Password must not exceed 128 characters.';
  return '';
}

export function validateConfirmPassword(confirmPassword, password) {
  if (typeof confirmPassword !== 'string' || confirmPassword.length === 0) {
    return 'Please confirm your password.';
  }
  if (confirmPassword !== password) return 'Passwords do not match.';
  return '';
}

export function validateLoginForm({ email, password }) {
  const errors = {};
  const emailError = validateEmail(email);
  const passwordError = validatePassword(password);
  if (emailError) errors.email = emailError;
  if (passwordError) errors.password = passwordError;
  return errors;
}

export function validateRegisterForm({ fullName, email, password, confirmPassword }) {
  const errors = {};
  const fullNameError = validateFullName(fullName);
  const emailError = validateEmail(email);
  const passwordError = validatePassword(password);
  const confirmPasswordError = validateConfirmPassword(confirmPassword, password);
  if (fullNameError) errors.fullName = fullNameError;
  if (emailError) errors.email = emailError;
  if (passwordError) errors.password = passwordError;
  if (confirmPasswordError) errors.confirmPassword = confirmPasswordError;
  return errors;
}
