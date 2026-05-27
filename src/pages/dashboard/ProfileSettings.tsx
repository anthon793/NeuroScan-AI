import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { userService } from '../../api';

const initialsFromName = (name: string): string => {
  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return initials || 'U';
};

const ProfileSettings: React.FC = () => {
  const { user, updateUser } = useAuth();
  const [fullName, setFullName] = useState(user?.name || '');
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setFullName(user?.name || '');
  }, [user?.name]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || isSaving) return;

    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setMessage({ type: 'error', text: 'Full name is required.' });
      return;
    }

    setIsSaving(true);
    setMessage(null);

    const avatar = initialsFromName(trimmedName);

    try {
      const updatedProfile = await userService.update(user.id, { name: trimmedName });
      updateUser({
        name: updatedProfile.name,
        email: updatedProfile.email,
        avatar: updatedProfile.avatar || avatar,
        department: updatedProfile.department,
      });
      setMessage({ type: 'success', text: 'Profile updated successfully.' });
    } catch {
      updateUser({ name: trimmedName, avatar });
      setMessage({ type: 'success', text: 'Profile updated for this session.' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto bg-white rounded-xl shadow-card p-8 mt-8">
      <h2 className="text-xl font-bold mb-4">Profile Settings</h2>
      <form className="space-y-6" onSubmit={handleSubmit}>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Full Name</label>
          <input
            type="text"
            className="w-full border border-gray-200 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary-500"
            placeholder="Your Name"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            disabled={!user || isSaving}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
          <input
            type="email"
            className="w-full border border-gray-200 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary-500"
            placeholder="you@email.com"
            value={user?.email || ''}
            readOnly
          />
        </div>
        {message && (
          <div
            className={`rounded-lg px-4 py-3 text-sm font-medium ${
              message.type === 'success'
                ? 'bg-green-50 text-green-700'
                : 'bg-red-50 text-red-700'
            }`}
          >
            {message.text}
          </div>
        )}
        <button
          type="submit"
          disabled={!user || isSaving || fullName.trim() === user?.name}
          className="w-full bg-primary-500 text-white font-semibold rounded-lg py-2 mt-4 hover:bg-primary-600 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isSaving ? 'Saving...' : 'Save Changes'}
        </button>
      </form>
    </div>
  );
};

export default ProfileSettings;
