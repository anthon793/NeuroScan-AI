import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  HiOutlineViewfinderCircle,
  HiOutlineSignal,
  HiOutlineClock,
  HiOutlineExclamationCircle,
  HiOutlineCheckCircle,
  HiOutlineArrowUpRight,
  HiOutlineUserGroup,
  HiOutlineArrowUturnRight,
} from 'react-icons/hi2';
import { LuBrain } from 'react-icons/lu';
import StatCard from '../../components/ui/StatCard';
import { useAuth } from '../../context/AuthContext';
import { dashboardService, patientService, scanService } from '../../api';
import type { DashboardStats, ScanRecord } from '../../api/types';

type OverviewStats = DashboardStats & {
  modelMAP: number;
  scansToday: number;
  pendingReview: number;
  weeklyUploaded: number;
};

type WeeklyScanChartPoint = {
  name: string;
  isoDate: string;
  dateLabel: string;
  scans: number;
  tumors: number;
  isZero: boolean;
  isToday: boolean;
};

type StatTrend = {
  value: number;
  label: string;
};

const Overview: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const toPercentValue = (value: number): number => {
    // Accept either ratio form (0-1) or percentage form (0-100).
    if (!Number.isFinite(value)) return 0;
    return value <= 1 ? value * 100 : value;
  };

  const formatShortDate = (value: string): string => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const formatWeekRange = (points: WeeklyScanChartPoint[]): string => {
    if (!points.length) return '';
    return `${formatShortDate(points[0].isoDate)} - ${formatShortDate(points[points.length - 1].isoDate)}`;
  };

  const toLocalDateKey = (value?: string | null): string => {
    if (!value) return '';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return String(value).slice(0, 10);
    }
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const getScanDateKey = (scan: ScanRecord): string => (
    toLocalDateKey(scan.createdAt || scan.date)
  );

  const percentageDelta = (current: number, previous: number): number => {
    if (!Number.isFinite(current) || !Number.isFinite(previous)) return 0;
    if (previous === 0) {
      return current === 0 ? 0 : 100;
    }
    return ((current - previous) / previous) * 100;
  };

  const buildDailyTrend = (current: number, previous: number): StatTrend => ({
    value: Number(percentageDelta(current, previous).toFixed(1)),
    label: 'vs yesterday',
  });

  const buildRollingWeekPoints = (source?: Array<{ day: string; date?: string; scans: number; detections: number }>): WeeklyScanChartPoint[] => {
    const today = new Date();
    return Array.from({ length: 7 }, (_, index) => {
      const current = new Date(today);
      current.setDate(today.getDate() - (6 - index));
      const fallbackIsoDate = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`;
      const item = source?.[index];
      const isoDate = item?.date || fallbackIsoDate;

      return {
        name: item?.day || current.toLocaleDateString(undefined, { weekday: 'short' }),
        isoDate,
        dateLabel: formatShortDate(isoDate),
        scans: item?.scans ?? 0,
        tumors: item?.detections ?? 0,
        isZero: (item?.scans ?? 0) === 0,
        isToday: isoDate === fallbackIsoDate && index === 6,
      };
    });
  };

  const [dashboardStats, setDashboardStats] = useState<OverviewStats>({
    totalScans: 0,
    tumorsDetected: 0,
    avgConfidence: 0,
    modelMap50: 0,
    activeModels: 0,
    pendingReviews: 0,
    totalPatients: 0,
    scansToday: 0,
    weeklyUploaded: 0,
    modelMAP: 0,
    pendingReview: 0,
  });
  const [loading, setLoading] = useState(true);
  const [scansPerDayData, setScansPerDayData] = useState<WeeklyScanChartPoint[]>([]);
  const [tumorTypeData, setTumorTypeData] = useState<Array<{ name: string; value: number; count: number; fill: string }>>([]);
  const [recentScans, setRecentScans] = useState<ScanRecord[]>([]);
  const [referredPatientsCount, setReferredPatientsCount] = useState(0);
  const [chartAnimationCycle, setChartAnimationCycle] = useState(0);
  const [statTrends, setStatTrends] = useState<{
    totalScans: StatTrend;
    tumorsDetected: StatTrend;
    avgConfidence: StatTrend;
  }>({
    totalScans: { value: 0, label: 'vs yesterday' },
    tumorsDetected: { value: 0, label: 'vs yesterday' },
    avgConfidence: { value: 0, label: 'vs yesterday' },
  });

  useEffect(() => {
    setLoading(true);
    Promise.all([
      dashboardService.getStats().then((data) => {
        const modelMap = data.modelMap50 ?? 0;
        setDashboardStats({
          ...data,
          modelMAP: modelMap,
          scansToday: data.scansToday ?? 0,
          pendingReview: data.pendingReviews,
          weeklyUploaded: data.weeklyUploaded ?? 0,
        });
      }).catch(() => {
        setDashboardStats((prev) => ({ ...prev }));
      }),
      (async () => {
        try {
          const data = await dashboardService.getWeeklyActivity();
          setScansPerDayData(buildRollingWeekPoints(data));
        } catch {
          setScansPerDayData(buildRollingWeekPoints());
        }
      })(),
      (async () => {
        const tumorTypeColors: Record<string, string> = {
          Pituitary: '#3B82F6', // Blue
          Meningioma: '#F59E0B', // Amber
          Glioma: '#F97316', // Orange
          'No Tumor': '#22C55E', // Green
        };
        try {
          const data = await dashboardService.getTumorDistribution();
          setTumorTypeData(
            data.map((d) => ({
              name: d.type,
              value: d.percentage,
              count: d.count,
              fill: tumorTypeColors[d.type] || '#A3A3A3', // fallback gray
            }))
          );
        } catch {
          setTumorTypeData([]);
        }
      })(),
      patientService.list({ page: 1, pageSize: 2000 }).then((data) => {
        setReferredPatientsCount(data.items.filter((patient) => patient.status === 'referred').length);
      }).catch(() => {
        setReferredPatientsCount(0);
      }),
      scanService.list({ page: 1, pageSize: 2000, sortBy: 'date', sortOrder: 'desc' }).then((data) => {
        setRecentScans(data.items.slice(0, 6));

        const today = new Date();
        const yesterday = new Date(today);
        yesterday.setDate(today.getDate() - 1);
        const todayKey = toLocalDateKey(today.toISOString());
        const yesterdayKey = toLocalDateKey(yesterday.toISOString());

        const todaysScans = data.items.filter((scan) => getScanDateKey(scan) === todayKey);
        const yesterdaysScans = data.items.filter((scan) => getScanDateKey(scan) === yesterdayKey);

        const todaysDetections = todaysScans.filter((scan) => scan.tumorDetected).length;
        const yesterdaysDetections = yesterdaysScans.filter((scan) => scan.tumorDetected).length;

        const todaysCompleted = todaysScans.filter((scan) => scan.status === 'completed' && scan.confidence > 0);
        const yesterdaysCompleted = yesterdaysScans.filter((scan) => scan.status === 'completed' && scan.confidence > 0);

        const todaysAvgConfidence = todaysCompleted.length
          ? todaysCompleted.reduce((sum, scan) => sum + scan.confidence, 0) / todaysCompleted.length
          : 0;
        const yesterdaysAvgConfidence = yesterdaysCompleted.length
          ? yesterdaysCompleted.reduce((sum, scan) => sum + scan.confidence, 0) / yesterdaysCompleted.length
          : 0;

        setStatTrends({
          totalScans: buildDailyTrend(todaysScans.length, yesterdaysScans.length),
          tumorsDetected: buildDailyTrend(todaysDetections, yesterdaysDetections),
          avgConfidence: buildDailyTrend(todaysAvgConfidence, yesterdaysAvgConfidence),
        });
      }).catch(() => {
        setRecentScans([]);
        setStatTrends({
          totalScans: { value: 0, label: 'vs yesterday' },
          tumorsDetected: { value: 0, label: 'vs yesterday' },
          avgConfidence: { value: 0, label: 'vs yesterday' },
        });
      }),
    ]).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (loading) return;
    if (!scansPerDayData.length && !tumorTypeData.length) return;

    let frameOne = 0;
    let frameTwo = 0;
    frameOne = window.requestAnimationFrame(() => {
      frameTwo = window.requestAnimationFrame(() => {
        setChartAnimationCycle((current) => current + 1);
      });
    });

    return () => {
      window.cancelAnimationFrame(frameOne);
      window.cancelAnimationFrame(frameTwo);
    };
  }, [loading, scansPerDayData, tumorTypeData]);

  const barChartKey = `weekly-bars-${chartAnimationCycle}-${scansPerDayData
    .map((point) => `${point.isoDate}-${point.scans}-${point.tumors}`)
    .join('|')}`;
  const pieChartKey = `tumor-pie-${chartAnimationCycle}-${tumorTypeData
    .map((item) => `${item.name}-${item.value}-${item.count}`)
    .join('|')}`;

  const statusColor: Record<string, string> = {
    completed: 'bg-green-100 text-green-700',
    processing: 'bg-blue-100 text-blue-700',
    pending: 'bg-amber-100 text-amber-700',
    failed: 'bg-red-100 text-red-700',
  };

  return (
    <div className={`space-y-6 transition-all duration-500 ${loading ? 'opacity-90' : 'opacity-100'}`}>
      {/* Header */}
      <div className={`transition-all duration-500 ${loading ? 'translate-y-1 opacity-90' : 'translate-y-0 opacity-100'}`}>
        <h1 className="text-2xl font-bold text-gray-900">Dashboard Overview</h1>
        <p className="text-gray-500 mt-1">
          Welcome back, {user?.name}. Here's what's happening today.
        </p>
      </div>

      {/* Stats Grid */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 transition-all duration-500 delay-75 ${loading ? 'translate-y-1 opacity-85' : 'translate-y-0 opacity-100'}`}>
        <StatCard
          title="Total MRI Scans"
          value={dashboardStats.totalScans.toLocaleString()}
          icon={LuBrain}
          color="blue"
          trend={statTrends.totalScans}
          index={0}
          loading={loading}
        />
        <StatCard
          title="Tumors Detected"
          value={dashboardStats.tumorsDetected.toLocaleString()}
          icon={HiOutlineViewfinderCircle}
          color="red"
          trend={statTrends.tumorsDetected}
          index={1}
          loading={loading}
        />
        <StatCard
          title="Avg Confidence"
          value={`${toPercentValue(dashboardStats.avgConfidence).toFixed(1)}%`}
          icon={HiOutlineSignal}
          color="green"
          trend={statTrends.avgConfidence}
          index={2}
          loading={loading}
        />
        <StatCard
          title="Total Patients"
          value={dashboardStats.totalPatients.toLocaleString()}
          icon={HiOutlineUserGroup}
          color="purple"
          meta={{
            value: referredPatientsCount,
            label: 'referred patients',
            icon: HiOutlineArrowUturnRight,
            valueClassName: 'text-amber-600',
            iconClassName: 'text-amber-500',
          }}
          index={3}
          loading={loading}
        />
      </div>

      {/* Charts Row */}
      <div className={`grid lg:grid-cols-3 gap-6 transition-all duration-500 delay-100 ${loading ? 'translate-y-1 opacity-85' : 'translate-y-0 opacity-100'}`}>
        {/* Scans Per Day - Bar Chart */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-gray-100 p-6 shadow-card transition-shadow duration-300 hover:shadow-elevated">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h3 className="text-base font-semibold text-gray-900">Weekly Scan Activity</h3>
              <p className="text-sm text-gray-500 mt-0.5">Rolling 7-day activity window</p>
              <p className="text-xs text-gray-400 mt-1">
                {formatWeekRange(scansPerDayData)}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <div className="flex items-center gap-1.5">
                <div className="w-2.5 h-2.5 rounded-full bg-primary-500" />
                <span className="text-gray-500">Scans</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="w-2.5 h-2.5 rounded-full bg-red-400" />
                <span className="text-gray-500">Tumors</span>
              </div>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart key={barChartKey} data={scansPerDayData} barGap={4}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis
                dataKey="name"
                axisLine={false}
                tickLine={false}
                tick={{ fontSize: 12, fill: '#94a3b8' }}
              />
              <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#94a3b8' }} />
              <Tooltip
                labelFormatter={(_label: string, payload: any[]) => {
                  const point = payload?.[0]?.payload as WeeklyScanChartPoint | undefined;
                  if (!point) return _label;
                  return `${point.name}, ${point.dateLabel}${point.isToday ? ' (Today)' : ''}`;
                }}
                formatter={(value: number, seriesName: string) => [
                  value,
                  seriesName === 'scans' ? 'Scans' : 'Tumors',
                ]}
                contentStyle={{
                  backgroundColor: '#fff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '12px',
                  boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)',
                  fontSize: '13px',
                }}
              />
              <Bar
                dataKey="scans"
                isAnimationActive
                animationDuration={700}
                animationBegin={80}
                radius={[6, 6, 0, 0]}
                shape={(props: any) => {
                  const { x, y, width, height, fill, payload } = props;
                  // If zero bar, draw outlined rectangle
                  if (payload.isZero) {
                    return (
                      <rect
                        x={x}
                        y={y + (height || 0) - 2}
                        width={width}
                        height={Math.max(2, height || 2)}
                        fill="transparent"
                        stroke="#E5E7EB"
                        strokeWidth={2}
                        rx={6}
                        ry={6}
                      />
                    );
                  }
                  // Normal filled bar
                  return (
                    <rect
                      x={x}
                      y={y}
                      width={width}
                      height={height}
                      fill={fill}
                      rx={6}
                      ry={6}
                    />
                  );
                }}
                fill="#0F4C81"
              />
              <Bar
                dataKey="tumors"
                fill="#EF4444"
                radius={[6, 6, 0, 0]}
                isAnimationActive
                animationDuration={700}
                animationBegin={180}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Tumor Types - Pie Chart */}
        <div className="bg-white rounded-xl border border-gray-100 p-6 shadow-card transition-shadow duration-300 hover:shadow-elevated">
          <h3 className="text-base font-semibold text-gray-900 mb-1">Tumor Classification</h3>
          <p className="text-sm text-gray-500 mb-4">Distribution by type</p>
          <ResponsiveContainer width="100%" height={200}>
            <PieChart key={pieChartKey}>
              <Pie
                data={tumorTypeData}
                cx="50%"
                cy="50%"
                innerRadius={55}
                outerRadius={85}
                paddingAngle={3}
                dataKey="value"
                isAnimationActive
                animationDuration={850}
                animationBegin={120}
              >
                {tumorTypeData.map((entry, index) => (
                  <Cell key={index} fill={entry.fill} />
                ))}
              </Pie>
              <Tooltip
                formatter={(value: number, name: string, props: any) => [
                  `${value}% (${props.payload.count} Scan${props.payload.count !== 1 ? 's' : ''})`,
                  props.payload.name,
                ]}
                contentStyle={{
                  backgroundColor: '#fff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '12px',
                  fontSize: '13px',
                }}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="space-y-2 mt-2">
            {tumorTypeData.map((item, i) => (
              <div key={i} className="flex items-center justify-between text-sm">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.fill }} />
                  <span className="text-gray-600">{item.name}</span>
                </div>
                <span className="font-semibold text-gray-900">{item.value}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Stats + Recent Scans */}
      <div className={`grid lg:grid-cols-3 gap-6 transition-all duration-500 delay-150 ${loading ? 'translate-y-1 opacity-85' : 'translate-y-0 opacity-100'}`}>
        {/* Quick Actions */}
        <div className="bg-white rounded-xl border border-gray-100 p-6 shadow-card transition-shadow duration-300 hover:shadow-elevated">
          <h3 className="text-base font-semibold text-gray-900 mb-4">Quick Stats</h3>
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3 bg-blue-50 rounded-xl">
              <div className="flex items-center gap-3">
                <HiOutlineClock className="w-5 h-5 text-blue-600" />
                <span className="text-sm font-medium text-blue-900">Weekly Uploads</span>
              </div>
              <span className="text-lg font-bold text-blue-600">{dashboardStats.weeklyUploaded}</span>
            </div>
            <div className="flex items-center justify-between p-3 bg-amber-50 rounded-xl">
              <div className="flex items-center gap-3">
                <HiOutlineExclamationCircle className="w-5 h-5 text-amber-600" />
                <span className="text-sm font-medium text-amber-900">Pending Review</span>
              </div>
              <span className="text-lg font-bold text-amber-600">{dashboardStats.pendingReview}</span>
            </div>
            <div className="flex items-center justify-between p-3 bg-green-50 rounded-xl">
              <div className="flex items-center gap-3">
                <HiOutlineCheckCircle className="w-5 h-5 text-green-600" />
                <span className="text-sm font-medium text-green-900">Detection Rate</span>
              </div>
              <span className="text-lg font-bold text-green-600">
                {dashboardStats.totalScans > 0
                  ? ((dashboardStats.tumorsDetected / dashboardStats.totalScans) * 100).toFixed(1)
                  : '0.0'}%
              </span>
            </div>
          </div>

          {/* Confidence Trend */}
          <div className="mt-6">
            <h4 className="text-sm font-semibold text-gray-700 mb-3">Confidence Trend</h4>
            <p className="text-xs text-gray-500 -mt-1 mb-3">
              Shows the daily share of scans with detected tumors over the rolling week.
            </p>
            <ResponsiveContainer width="100%" height={100}>
              <LineChart
                data={scansPerDayData.map((d) => ({
                  day: d.name.charAt(0),
                  conf: d.scans > 0 ? Math.round((d.tumors > 0 ? (d.tumors / d.scans) * 100 : 0)) : 0,
                }))}
              >
                <Line
                  type="monotone"
                  dataKey="conf"
                  stroke="#0F4C81"
                  strokeWidth={2}
                  dot={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#fff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  formatter={(val: number) => [`${val}%`, 'Confidence']}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Recent Scans Table */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-gray-100 shadow-card transition-shadow duration-300 hover:shadow-elevated">
          <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-gray-900">Recent Scans</h3>
              <p className="text-sm text-gray-500 mt-0.5">Latest MRI scan results</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/dashboard/scan-logs')}
              className="text-sm font-medium text-primary-500 hover:text-primary-700 flex items-center gap-1 transition-colors"
            >
              View All <HiOutlineArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">
                    Patient
                  </th>
                  <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">
                    Scan ID
                  </th>
                  <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">
                    Status
                  </th>
                  <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">
                    Result
                  </th>
                  <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">
                    Confidence
                  </th>
                </tr>
              </thead>
              <tbody>
                {recentScans.slice(0, 6).map((scan) => (
                  <tr
                    key={scan.id}
                    className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors"
                  >
                    <td className="px-6 py-3.5">
                      <div>
                        <p className="text-sm font-medium text-gray-900">{scan.patientName}</p>
                        <p className="text-xs text-gray-400">{scan.patientId}</p>
                      </div>
                    </td>
                    <td className="px-6 py-3.5">
                      <span className="text-sm text-gray-600 font-mono">{scan.id}</span>
                    </td>
                    <td className="px-6 py-3.5">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize ${statusColor[scan.status]}`}
                      >
                        {scan.status}
                      </span>
                    </td>
                    <td className="px-6 py-3.5">
                      {scan.status === 'completed' ? (
                        <span
                          className={`text-sm font-medium ${
                            scan.tumorDetected ? 'text-red-600' : 'text-green-600'
                          }`}
                        >
                          {scan.tumorDetected ? scan.tumorType : 'No Tumor'}
                        </span>
                      ) : (
                        <span className="text-sm text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-6 py-3.5">
                      {scan.confidence > 0 ? (
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-1.5 bg-gray-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-primary-500 rounded-full"
                              style={{ width: `${Math.min(toPercentValue(scan.confidence), 100)}%` }}
                            />
                          </div>
                          <span className="text-xs font-semibold text-gray-700">
                            {toPercentValue(scan.confidence).toFixed(1)}%
                          </span>
                        </div>
                      ) : (
                        <span className="text-sm text-gray-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Overview;
