import React, { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  User,
  Settings,
  CreditCard,
  HelpCircle,
  LogOut,
  ChevronDown,
} from 'lucide-react';
import { Badge } from '../Badge';
import Toast from '../Toast';
import { useToast } from '../../hooks/useToast';
import { useAuth } from '../../context/AuthContext';
import { UserAvatar, getDisplayName } from '../auth/UserAvatar';

export function UserMenu() {
  const { user, logout, isLoggingOut } = useAuth();
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const [toast, showToast] = useToast();

  const displayName = getDisplayName(user);
  const displayEmail = user?.email || '';

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && isOpen) {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleLogout = async () => {
    if (isLoggingOut) return;
    setIsOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="relative" ref={menuRef}>
      <Toast message={toast} />
      {/* Trigger Button */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-controls="account-menu"
        aria-label={`Open account menu for ${displayName}`}
        className="flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-background transition-colors focus:outline-none focus:ring-2 focus:ring-accent select-none"
      >
        <UserAvatar
          fullName={user?.fullName}
          email={user?.email}
          avatarUrl={user?.avatarUrl}
          sizeClass="h-9 w-9 rounded-full text-xs shadow-subtle"
        />
        <div className="hidden md:flex flex-col text-left">
          <span className="text-xs font-semibold text-primary leading-tight">
            {displayName}
          </span>
          <span className="text-[11px] text-text-secondary leading-tight">
            Pro Plan
          </span>
        </div>
        <ChevronDown
          className={`h-4 w-4 text-text-secondary transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-primary' : ''
          }`}
        />
      </button>

      {/* Dropdown Menu */}
      <div
        id="account-menu"
        hidden={!isOpen}
        className={`absolute right-0 mt-2 w-56 bg-surface rounded-2xl border border-border shadow-dropdown py-2 z-50 ${
          isOpen ? 'animate-in fade-in-0 zoom-in-95 duration-150' : 'hidden'
        }`}
      >
          {/* Header Info */}
          <div className="px-4 py-2.5 border-b border-border-subtle">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-bold text-primary truncate">{displayName}</span>
              <Badge variant="accent" size="sm">
                Pro
              </Badge>
            </div>
            {displayEmail && (
              <p className="text-[11px] text-text-secondary truncate">
                {displayEmail}
              </p>
            )}
          </div>

          {/* Links */}
          <div className="py-1.5">
            <Link
              to="/settings"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-text-secondary hover:text-primary hover:bg-background transition-colors"
            >
              <User className="h-4 w-4" />
              <span>My Profile</span>
            </Link>
            <Link
              to="/settings"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-text-secondary hover:text-primary hover:bg-background transition-colors"
            >
              <Settings className="h-4 w-4" />
              <span>Account Settings</span>
            </Link>
            <Link
              to="/settings"
              onClick={() => setIsOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-text-secondary hover:text-primary hover:bg-background transition-colors"
            >
              <CreditCard className="h-4 w-4" />
              <span>Billing & Plan</span>
            </Link>
          </div>

          <div className="border-t border-border-subtle my-1" />

          {/* Help & Logout */}
          <div className="py-1">
            <button
              onClick={() => {
                showToast('Support is not available in this demonstration.');
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-text-secondary hover:text-primary hover:bg-background transition-colors text-left"
            >
              <HelpCircle className="h-4 w-4" />
              <span>Help & Support</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="w-full flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-red-600 hover:bg-red-50 transition-colors text-left disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <LogOut className="h-4 w-4" />
              <span>{isLoggingOut ? 'Logging out...' : 'Log Out'}</span>
            </button>
          </div>
      </div>
    </div>
  );
}

export default UserMenu;
