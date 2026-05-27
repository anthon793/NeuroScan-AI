import React, { useEffect, useMemo, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { LuBrain } from 'react-icons/lu';
import {
  HiOutlineChevronDown,
  HiOutlineChevronLeft,
  HiOutlineChevronRight,
  HiOutlineCpuChip,
  HiOutlineXMark,
} from 'react-icons/hi2';
import { useAuth } from '../../context/AuthContext';
import { navigationItems } from '../../data/mockData';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  isMobile?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({
  collapsed,
  onToggle,
  isMobile = false,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const { user } = useAuth();
  const location = useLocation();
  const [modelExpanded, setModelExpanded] = useState(false);

  const filteredNav = navigationItems.filter(
    (item) => user && item.roles.includes(user.role)
  );

  const modelPaths = ['/dashboard/training', '/dashboard/datasets', '/dashboard/metrics'];
  const modelOrder: Record<string, number> = {
    '/dashboard/training': 0,
    '/dashboard/datasets': 1,
    '/dashboard/metrics': 2,
  };

  const modelItems = useMemo(
    () => filteredNav
      .filter((item) => modelPaths.includes(item.path))
      .sort((a, b) => modelOrder[a.path] - modelOrder[b.path]),
    [filteredNav],
  );

  const otherItems = useMemo(
    () => filteredNav.filter((item) => !modelPaths.includes(item.path)),
    [filteredNav],
  );

  const settingsItem = useMemo(
    () => otherItems.find((item) => item.path === '/dashboard/settings'),
    [otherItems],
  );

  const nonSettingsItems = useMemo(
    () => otherItems.filter((item) => item.path !== '/dashboard/settings'),
    [otherItems],
  );

  const isModelActive = modelItems.some((item) => location.pathname === item.path);
  const isModelHighlighted = isModelActive || modelExpanded;

  useEffect(() => {
    if (isModelActive) {
      setModelExpanded(true);
    }
  }, [isModelActive]);

  const isCompact = !isMobile && collapsed;

  return (
    <>
      {isMobile && mobileOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          className="fixed inset-0 z-30 bg-gray-950/45 backdrop-blur-[1px] lg:hidden"
          onClick={onCloseMobile}
        />
      )}
      <aside
        className={`fixed left-0 top-0 h-screen bg-white border-r border-gray-200 z-40 flex flex-col transition-all duration-300 ease-in-out ${
          isMobile
            ? `w-[17.5rem] max-w-[82vw] ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`
            : collapsed
              ? 'w-[72px]'
              : 'w-64'
        }`}
      >
      {/* Logo */}
      <div className="h-16 flex items-center gap-3 px-4 border-b border-gray-100 flex-shrink-0">
        <div className="w-9 h-9 bg-primary-500 rounded-xl flex items-center justify-center flex-shrink-0">
          <LuBrain className="w-5 h-5 text-white" />
        </div>
        {!isCompact && (
          <div className="animate-fade-in">
            <h1 className="text-base font-bold text-gray-900 leading-none">NeuroScan</h1>
            <p className="text-[10px] font-medium text-primary-500 tracking-wider uppercase">
              AI Platform
            </p>
          </div>
        )}
        {isMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            className="ml-auto rounded-lg p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
          >
            <HiOutlineXMark className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 py-4 px-3 overflow-y-auto scrollbar-thin">
        <div className="space-y-1">
          {nonSettingsItems.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.path === '/dashboard'}
              onClick={() => isMobile && onCloseMobile?.()}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group ${
                  isActive
                    ? 'bg-primary-500 text-white shadow-md shadow-primary-500/25'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                } ${isCompact ? 'justify-center' : ''}`
              }
              title={isCompact ? item.label : undefined}
            >
              <item.icon className="w-5 h-5 flex-shrink-0" />
              {!isCompact && <span className="animate-fade-in">{item.label}</span>}
              {!isCompact && item.badge && (
                <span className="ml-auto bg-red-100 text-red-700 text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                  {item.badge}
                </span>
              )}
            </NavLink>
          ))}

          {modelItems.length > 0 && (
            <div className="space-y-1 pt-1">
              <button
                type="button"
                onClick={() => !isCompact && setModelExpanded((prev) => !prev)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group ${
                  isModelHighlighted
                    ? 'bg-primary-500 text-white shadow-md shadow-primary-500/25'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                } ${isCompact ? 'justify-center cursor-default' : ''}`}
                title={isCompact ? 'Model' : undefined}
              >
                <HiOutlineCpuChip className="w-5 h-5 flex-shrink-0" />
                {!isCompact && (
                  <>
                    <span className="animate-fade-in">Model</span>
                    <HiOutlineChevronDown
                      className={`ml-auto w-4 h-4 transition-transform ${modelExpanded ? 'rotate-180' : ''}`}
                    />
                  </>
                )}
              </button>

              {!isCompact && modelExpanded && (
                <div className="space-y-1">
                  {modelItems.map((item) => (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      onClick={() => isMobile && onCloseMobile?.()}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium transition-all duration-200 ${
                          isActive
                            ? 'text-primary-700 bg-transparent'
                            : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                        }`
                      }
                    >
                      <item.icon className="w-[18px] h-[18px] flex-shrink-0" />
                      <span>{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              )}
            </div>
          )}

          {settingsItem && (
            <NavLink
              key={settingsItem.path}
              to={settingsItem.path}
              end={settingsItem.path === '/dashboard'}
              onClick={() => isMobile && onCloseMobile?.()}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group ${
                  isActive
                    ? 'bg-primary-500 text-white shadow-md shadow-primary-500/25'
                    : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                } ${isCompact ? 'justify-center' : ''}`
              }
              title={isCompact ? settingsItem.label : undefined}
            >
              <settingsItem.icon className="w-5 h-5 flex-shrink-0" />
              {!isCompact && <span className="animate-fade-in">{settingsItem.label}</span>}
              {!isCompact && settingsItem.badge && (
                <span className="ml-auto bg-red-100 text-red-700 text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                  {settingsItem.badge}
                </span>
              )}
            </NavLink>
          )}
        </div>
      </nav>

      {/* Collapse Toggle */}
      {!isMobile && (
        <div className="px-3 py-3 border-t border-gray-100">
          <button
            onClick={onToggle}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-sm font-medium text-gray-500 hover:bg-gray-50 hover:text-gray-700 transition-colors"
          >
            {collapsed ? (
              <HiOutlineChevronRight className="w-4 h-4" />
            ) : (
              <>
                <HiOutlineChevronLeft className="w-4 h-4" />
                <span>Collapse</span>
              </>
            )}
          </button>
        </div>
      )}
      </aside>
    </>
  );
};

export default Sidebar;
