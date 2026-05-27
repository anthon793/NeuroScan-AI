import React, { useEffect, useState } from 'react';

interface PdfPagesViewerProps {
  source: string | Blob;
}

const PdfPagesViewer: React.FC<PdfPagesViewerProps> = ({ source }) => {
  const [fallbackSrc, setFallbackSrc] = useState<string>('');

  useEffect(() => {
    if (typeof source === 'string') {
      setFallbackSrc(source);
      return undefined;
    }

    const objectUrl = URL.createObjectURL(source);
    setFallbackSrc(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [source]);

  return (
    <div className="rounded-xl border border-gray-200 bg-slate-50 p-4">
      {fallbackSrc ? (
        <iframe
          title="PDF preview"
          src={fallbackSrc}
          className="h-[680px] w-full rounded-lg border border-gray-200 bg-white"
        />
      ) : (
        <div className="flex h-[680px] items-center justify-center text-sm text-gray-500">
          Loading PDF preview...
        </div>
      )}
    </div>
  );
};

export default PdfPagesViewer;
