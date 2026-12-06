import React, { useEffect, useState } from 'react';

export function getDisplayName(user) {
  const fullName = typeof user?.fullName === 'string' ? user.fullName.trim() : '';
  if (fullName) return fullName;

  const email = typeof user?.email === 'string' ? user.email.trim() : '';
  if (email) return email.split('@')[0] || 'User';

  return 'User';
}

export function getFirstName(user) {
  const fullName = typeof user?.fullName === 'string' ? user.fullName.trim() : '';
  if (fullName) {
    return fullName.split(/\s+/)[0];
  }
  return '';
}

export function getUserInitials(fullName, email) {
  const trimmedName = typeof fullName === 'string' ? fullName.trim() : '';
  if (trimmedName) {
    const words = trimmedName.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
    }
    return words[0].slice(0, 2).toUpperCase();
  }

  const trimmedEmail = typeof email === 'string' ? email.trim() : '';
  if (trimmedEmail) {
    return trimmedEmail.slice(0, 2).toUpperCase();
  }

  return 'U';
}

/**
 * Displays the user's avatar image when available, falling back to initials
 * if avatarUrl is absent or fails to load.
 */
export function UserAvatar({
  fullName,
  email,
  avatarUrl,
  sizeClass = 'h-9 w-9 text-xs rounded-full',
  className = '',
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const initials = getUserInitials(fullName, email);
  const showImage = Boolean(avatarUrl) && !imageFailed;

  if (showImage) {
    return (
      <img
        src={avatarUrl}
        alt={fullName || email || 'User avatar'}
        onError={() => setImageFailed(true)}
        className={`${sizeClass} object-cover shrink-0 bg-primary ${className}`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} bg-primary flex items-center justify-center text-white font-bold shrink-0 select-none ${className}`}
    >
      {initials}
    </div>
  );
}

export default UserAvatar;
