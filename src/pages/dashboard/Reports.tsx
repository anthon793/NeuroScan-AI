import React, { useEffect, useMemo, useState } from 'react';
import {
  HiOutlineArrowDownTray,
  HiOutlineCalendarDays,
  HiOutlineDocumentMagnifyingGlass,
  HiOutlineDocumentText,
  HiOutlineFunnel,
  HiOutlineTableCells,
} from 'react-icons/hi2';
import { scanService } from '../../api';
import type { ScanRecord } from '../../api/types';
import Modal from '../../components/ui/Modal';

const Reports: React.FC = () => {
  const reportModelLabel = 'YOLOv8m + CBAM + Refinement block';

  const getLocalDateInputValue = (): string => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const [selectedDate, setSelectedDate] = useState<string>(getLocalDateInputValue());
  const [allScans, setAllScans] = useState<ScanRecord[]>([]);
  const [isLoadingScans, setIsLoadingScans] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [isPdfPreviewOpen, setIsPdfPreviewOpen] = useState(false);
  const [showCsvConfirm, setShowCsvConfirm] = useState(false);

  const getScanTimestamp = (scan: ScanRecord): string => (
    scan.createdAt || scan.date || ''
  );

  const toDateKey = (rawDate: string): string => {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const day = String(parsed.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }

    const directMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
    if (directMatch) return directMatch[1];
    return '';
  };

  const getDisplayTimestamp = (rawDate: string): string => {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleString();
    }

    const directMatch = rawDate.match(/^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2})(?::\d{2})?/);
    if (directMatch) {
      return `${directMatch[1]} ${directMatch[2]}`;
    }

    return rawDate;
  };

  useEffect(() => {
    setIsLoadingScans(true);
    setLoadError('');
    scanService
      .list({ page: 1, pageSize: 2000, sortBy: 'date', sortOrder: 'desc' })
      .then((data) => {
        setAllScans(data.items);
      })
      .catch(() => {
        setLoadError('Unable to load scans for reporting.');
        setAllScans([]);
      })
      .finally(() => {
        setIsLoadingScans(false);
      });
  }, []);

  const dailyScans = useMemo(
    () => allScans.filter((scan) => toDateKey(getScanTimestamp(scan)) === selectedDate),
    [allScans, selectedDate],
  );

  const tumorDetectedCount = dailyScans.filter((scan) => scan.tumorDetected).length;
  const averageConfidence = dailyScans.length
    ? dailyScans.reduce((sum, scan) => sum + scan.confidence, 0) / dailyScans.length
    : 0;

  const downloadBlob = (blob: Blob, filename: string) => {
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(objectUrl);
  };

  const buildPdfLikeHtml = (rows: ScanRecord[]): string => {
    const tableRows = rows.map((scan) => `
      <tr>
        <td>${getDisplayTimestamp(getScanTimestamp(scan))}</td>
        <td>${scan.patientName}</td>
        <td>${scan.id}</td>
        <td>${scan.status}</td>
        <td>${scan.tumorDetected ? 'Detected' : 'None'}</td>
        <td>${scan.tumorType || '-'}</td>
        <td>${scan.location || '-'}</td>
        <td>${(scan.confidence * 100).toFixed(1)}%</td>
      </tr>
    `).join('');

    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Daily Scan Report ${selectedDate}</title>
    <style>
      body { font-family: 'Segoe UI', Tahoma, sans-serif; margin: 24px; color: #0f172a; }
      .header { background: linear-gradient(90deg, #0f4c81, #1f7ab9); color: #fff; padding: 14px 18px; border-radius: 10px; }
      .subtitle { margin-top: 6px; font-size: 13px; opacity: 0.95; }
      .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 14px 0 18px; }
      .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; }
      .card h4 { margin: 0; color: #64748b; font-size: 12px; text-transform: uppercase; letter-spacing: .02em; }
      .card p { margin: 6px 0 0; font-size: 20px; font-weight: 700; color: #0f172a; }
      table { width: 100%; border-collapse: collapse; font-size: 12px; }
      thead th { background: #eaf3fb; color: #0f4c81; text-align: left; padding: 10px 8px; border-bottom: 1px solid #cfe2f3; }
      tbody td { padding: 8px; border-bottom: 1px solid #e2e8f0; }
      tbody tr:nth-child(even) { background: #f8fafc; }
      .footer { margin-top: 14px; color: #64748b; font-size: 11px; }
      @page { size: A4; margin: 10mm; }
      @media print { body { margin: 0; } }
    </style>
  </head>
  <body>
    <div class="header">
      <h2 style="margin: 0;">Daily Scan Report</h2>
      <div class="subtitle">Date: ${selectedDate}</div>
      <div class="subtitle">Model: ${reportModelLabel}</div>
    </div>

    <div class="summary">
      <div class="card"><h4>Total Scans</h4><p>${rows.length}</p></div>
      <div class="card"><h4>Tumors Detected</h4><p>${tumorDetectedCount}</p></div>
      <div class="card"><h4>Avg Confidence</h4><p>${(averageConfidence * 100).toFixed(1)}%</p></div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Timestamp</th>
          <th>Patient</th>
          <th>Scan ID</th>
          <th>Status</th>
          <th>Tumor</th>
          <th>Type</th>
          <th>Location</th>
          <th>Confidence</th>
        </tr>
      </thead>
      <tbody>${tableRows}</tbody>
    </table>

    <div class="footer">Generated by NeuroScan Reports | ${reportModelLabel}</div>
  </body>
</html>`;
  };

  const printPdfLikeReport = (rows: ScanRecord[]) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument;
    if (!doc) {
      document.body.removeChild(iframe);
      setExportError('Could not initialize PDF print preview. Please try again.');
      return;
    }

    doc.open();
    doc.write(buildPdfLikeHtml(rows));
    doc.close();

    iframe.onload = () => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
      }, 1200);
    };
  };

  const toCsv = (rows: ScanRecord[]): string => {
    const escape = (v: string | number | boolean | null | undefined) => {
      const text = String(v ?? '');
      if (text.includes(',') || text.includes('"') || text.includes('\n')) {
        return `"${text.replace(/"/g, '""')}"`;
      }
      return text;
    };

    const header = [
      'Scan ID',
      'Patient ID',
      'Patient Name',
      'Date',
      'Status',
      'Tumor Detected',
      'Tumor Type',
      'Location',
      'Confidence',
      'Uploaded By',
    ];

    const body = rows.map((scan) => [
      escape(scan.id),
      escape(scan.patientId),
      escape(scan.patientName),
      escape(getScanTimestamp(scan)),
      escape(scan.status),
      escape(scan.tumorDetected ? 'Yes' : 'No'),
      escape(scan.tumorType || '-'),
      escape(scan.location || '-'),
      escape(`${(scan.confidence * 100).toFixed(1)}%`),
      escape(scan.uploadedBy),
    ].join(','));

    return [header.join(','), ...body].join('\n');
  };

  const exportDailyReport = async (format: 'pdf' | 'csv', mode: 'download' | 'view') => {
    if (!dailyScans.length) return;
    setIsExporting(true);
    setExportError('');

    try {
      if (format === 'pdf') {
        if (mode === 'view') {
          setIsPdfPreviewOpen(true);
        } else {
          printPdfLikeReport(dailyScans);
        }
      } else {
        // CSV download only after confirmation
        const csv = toCsv(dailyScans);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        downloadBlob(blob, `daily-scan-report-${selectedDate}.csv`);
      }
    } catch {
      setExportError('Could not export report. Please try again.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Reports</h1>
        <p className="text-gray-500 mt-1">Daily scan reporting with full details, PDF viewing/download, and CSV export.</p>
        <p className="text-xs font-medium text-primary-600 mt-2">Detection model: {reportModelLabel}</p>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-card">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-center gap-2">
            <HiOutlineCalendarDays className="w-5 h-5 text-gray-400" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500"
            />
          </div>
          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
            <button
              type="button"
              disabled={!dailyScans.length || isExporting}
              onClick={() => exportDailyReport('pdf', 'view')}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-3 py-2 rounded-lg border border-primary-200 bg-primary-50 text-primary-700 text-sm font-semibold hover:bg-primary-100 transition-colors disabled:opacity-50"
            >
              <HiOutlineDocumentMagnifyingGlass className="w-4 h-4" />
              View PDF
            </button>
            <button
              type="button"
              disabled={!dailyScans.length || isExporting}
              onClick={() => exportDailyReport('pdf', 'download')}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-3 py-2 rounded-lg bg-primary-600 text-white text-sm font-semibold hover:bg-primary-700 transition-colors disabled:opacity-50"
            >
              <HiOutlineArrowDownTray className="w-4 h-4" />
              Download PDF
            </button>
            <button
              type="button"
              disabled={!dailyScans.length || isExporting}
              onClick={() => setShowCsvConfirm(true)}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
            >
              <HiOutlineTableCells className="w-4 h-4" />
              Download CSV
            </button>
                <Modal
                  isOpen={showCsvConfirm}
                  onClose={() => setShowCsvConfirm(false)}
                  title="Download CSV Report?"
                  maxWidth="sm"
                >
                  <div className="space-y-4">
                    <p className="text-gray-700 text-sm">
                      Are you sure you want to download the CSV report for <span className="font-semibold">{selectedDate}</span>?<br/>
                      This will export all scan records for the selected day.
                    </p>
                    <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:items-center sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setShowCsvConfirm(false)}
                        className="w-full sm:w-auto px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="w-full sm:w-auto px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition-colors"
                        onClick={async () => {
                          setShowCsvConfirm(false);
                          await exportDailyReport('csv', 'download');
                        }}
                      >
                        Download CSV
                      </button>
                    </div>
                  </div>
                </Modal>
          </div>
        </div>
        {exportError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {exportError}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-card">
          <p className="text-xs text-gray-500">Scans for day</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{dailyScans.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-card">
          <p className="text-xs text-gray-500">Tumors detected</p>
          <p className="text-2xl font-bold text-red-600 mt-1">{tumorDetectedCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-100 p-4 shadow-card">
          <p className="text-xs text-gray-500">Avg confidence</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{(averageConfidence * 100).toFixed(1)}%</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-gray-100 shadow-card">
        <div className="px-4 py-4 sm:px-6 border-b border-gray-100 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-gray-900">Daily Scan Details</h3>
            <p className="text-sm text-gray-500 mt-0.5">All scan details for {selectedDate}</p>
          </div>
          <HiOutlineFunnel className="hidden sm:block w-4 h-4 text-gray-300" />
        </div>

        {isLoadingScans ? (
          <div className="px-4 py-8 sm:px-6 text-sm text-gray-500">Loading scans...</div>
        ) : loadError ? (
          <div className="px-4 py-8 sm:px-6 text-sm text-red-600">{loadError}</div>
        ) : dailyScans.length === 0 ? (
          <div className="py-12 text-center">
            <HiOutlineDocumentText className="w-10 h-10 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500 text-sm">No scans found for this day.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-[860px] text-sm">
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Scan ID</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Tumor</th>
                  <th className="px-4 py-3">Type / Location</th>
                  <th className="px-4 py-3">Confidence</th>
                  <th className="px-4 py-3">Uploaded By</th>
                </tr>
              </thead>
              <tbody>
                {dailyScans.map((scan) => (
                  <tr key={scan.id} className="border-b border-gray-100 hover:bg-gray-50/50">
                    <td className="px-4 py-3 text-gray-700">
                      {getDisplayTimestamp(getScanTimestamp(scan))}
                    </td>
                    <td className="px-4 py-3 text-gray-900 font-medium">{scan.patientName}</td>
                    <td className="px-4 py-3 text-gray-600 font-mono text-xs">{scan.id}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-700 capitalize">
                        {scan.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-700">{scan.tumorDetected ? 'Detected' : 'None'}</td>
                    <td className="px-4 py-3 text-gray-700">{scan.tumorType || '-'} / {scan.location || '-'}</td>
                    <td className="px-4 py-3 text-gray-700">{(scan.confidence * 100).toFixed(1)}%</td>
                    <td className="px-4 py-3 text-gray-700">{scan.uploadedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        isOpen={isPdfPreviewOpen}
        onClose={() => setIsPdfPreviewOpen(false)}
        title="Daily Scan PDF Preview"
        maxWidth="6xl"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-700">
            In-page PDF preview. Use Download PDF to open the print dialog and save as PDF.
          </div>

          <div className="rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-4 bg-gradient-to-r from-blue-700 to-cyan-600 text-white">
              <h3 className="text-lg font-semibold">Daily Scan Report</h3>
              <p className="text-xs text-blue-100 mt-1">Date: {selectedDate}</p>
              <p className="text-xs text-blue-100 mt-1">Model: {reportModelLabel}</p>
            </div>

            <div className="p-4 bg-white">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                  <p className="text-[11px] uppercase text-gray-500 font-semibold">Total Scans</p>
                  <p className="text-xl font-bold text-gray-900">{dailyScans.length}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                  <p className="text-[11px] uppercase text-gray-500 font-semibold">Tumors Detected</p>
                  <p className="text-xl font-bold text-red-600">{tumorDetectedCount}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                  <p className="text-[11px] uppercase text-gray-500 font-semibold">Avg Confidence</p>
                  <p className="text-xl font-bold text-gray-900">{(averageConfidence * 100).toFixed(1)}%</p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="bg-blue-50 border-y border-blue-100">
                    <tr className="text-left text-blue-800">
                      <th className="px-3 py-2 font-semibold">Timestamp</th>
                      <th className="px-3 py-2 font-semibold">Patient</th>
                      <th className="px-3 py-2 font-semibold">Scan ID</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold">Tumor</th>
                      <th className="px-3 py-2 font-semibold">Type</th>
                      <th className="px-3 py-2 font-semibold">Location</th>
                      <th className="px-3 py-2 font-semibold">Confidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyScans.map((scan, index) => (
                      <tr key={scan.id} className={index % 2 === 0 ? 'bg-white' : 'bg-gray-50'}>
                        <td className="px-3 py-2 text-gray-700">{getDisplayTimestamp(getScanTimestamp(scan))}</td>
                        <td className="px-3 py-2 text-gray-900 font-medium">{scan.patientName}</td>
                        <td className="px-3 py-2 text-gray-600 font-mono">{scan.id}</td>
                        <td className="px-3 py-2 text-gray-700 capitalize">{scan.status}</td>
                        <td className="px-3 py-2 text-gray-700">{scan.tumorDetected ? 'Detected' : 'None'}</td>
                        <td className="px-3 py-2 text-gray-700">{scan.tumorType || '-'}</td>
                        <td className="px-3 py-2 text-gray-700">{scan.location || '-'}</td>
                        <td className="px-3 py-2 text-gray-700">{(scan.confidence * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setIsPdfPreviewOpen(false)}
              className="w-full sm:w-auto px-4 py-2 rounded-lg border border-gray-300 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => exportDailyReport('pdf', 'download')}
              className="w-full sm:w-auto px-4 py-2 rounded-lg bg-primary-600 text-sm font-semibold text-white hover:bg-primary-700 transition-colors"
            >
              Download PDF
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default Reports;
