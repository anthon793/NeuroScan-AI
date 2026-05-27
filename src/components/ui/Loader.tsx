import React from 'react';
import { LuBrain } from 'react-icons/lu';

const Loader: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    className={`flex min-h-[52vh] items-center justify-center px-6 py-12 ${className}`}
    data-testid="loader"
  >
    <div className="relative overflow-hidden rounded-[28px] border border-primary-100 bg-white px-10 py-9 shadow-[0_24px_60px_-28px_rgba(15,76,129,0.28)]">
      <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary-300 via-primary-500 to-cyan-400" />

      <div className="flex flex-col items-center text-center">
        <div className="relative mb-5 flex h-20 w-20 items-center justify-center">
          <span className="absolute h-20 w-20 rounded-full border border-primary-200 bg-primary-50/70" />
          <span className="absolute h-20 w-20 rounded-full border border-primary-300/80 animate-ping opacity-30" />
          <span className="absolute h-14 w-14 rounded-2xl bg-primary-500 shadow-lg shadow-primary-500/30" />
          <LuBrain className="relative z-10 h-8 w-8 text-white" />
        </div>

        <p className="text-base font-semibold text-gray-900">Preparing dashboard</p>
        <p className="mt-1 text-sm text-gray-500">Loading scan activity, reports, and analytics.</p>

        <div className="mt-6 flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-primary-500 animate-bounce [animation-delay:-0.2s]" />
          <span className="h-2.5 w-2.5 rounded-full bg-primary-400 animate-bounce [animation-delay:-0.1s]" />
          <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 animate-bounce" />
        </div>
      </div>
    </div>
  </div>
);

export default Loader;
