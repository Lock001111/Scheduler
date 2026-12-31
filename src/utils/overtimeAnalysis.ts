import ExcelJS from 'exceljs';
import type {
  AppState,
  OvertimeLogEntry,
  TechRole,
} from '../types/schedule';
import { formatDateID } from './dates';
import { triggerBlobDownload } from './exportUtils';
import { sanitizeWorksheetStrings } from './richText';

export type OvertimeReviewStatus = 'perlu_dikaji' | 'pantau' | 'normal';

export const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export interface TechOvertimeYearlyRow {
  techUid: string;
  empId: string;
  techName: string;
  role: TechRole;
  homeBuilding: string;
  isActive: boolean;
  totalCount: number;
  saturdayCount: number;
  sundayCount: number;
  totalHours: number;
  saturdayHours: number;
  sundayHours: number;
  cancelledCount: number;
  monthlyCounts: number[];
  monthlyHours: number[];
  entries: OvertimeLogEntry[];
  reviewStatus: OvertimeReviewStatus;
  reviewReason: string;
}

export interface YearlyOvertimeAnalysis {
  year: number;
  thresholdCount: number;
  thresholdHours: number;
  kpi: {
    totalEvents: number;
    totalHours: number;
    saturdayEvents: number;
    sundayEvents: number;
    involvedTechCount: number;
    reviewTechCount: number;
    watchTechCount: number;
    avgCountPerTech: number;
    avgHoursPerTech: number;
  };
  techRows: TechOvertimeYearlyRow[];
  reviewTargets: TechOvertimeYearlyRow[];
  yearEntries: OvertimeLogEntry[];
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function buildYearlyOvertimeAnalysis(
  state: AppState,
  year: number
): YearlyOvertimeAnalysis {
  const thresholdCount = Math.max(1, state.overtimeReviewThresholdCount ?? 6);
  const thresholdHours = Math.max(1, state.overtimeReviewThresholdHours ?? 36);

  const allLogs = state.overtimeLogs || [];
  const yearEntries = allLogs
    .filter((l) => l.year === year)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const logsByTech = new Map<string, OvertimeLogEntry[]>();
  yearEntries.forEach((entry) => {
    const arr = logsByTech.get(entry.techUid);
    if (arr) arr.push(entry);
    else logsByTech.set(entry.techUid, [entry]);
  });

  const activeEntries = yearEntries.filter((e) => e.status !== 'Dibatalkan');
  const saturdayEvents = activeEntries.filter((e) => e.dayType === 'Sabtu').length;
  const sundayEvents = activeEntries.filter((e) => e.dayType === 'Minggu').length;
  const totalEvents = activeEntries.length;
  const totalHours = round1(activeEntries.reduce((s, e) => s + (e.durationHours || 0), 0));

  const activeInvolvedSet = new Set(activeEntries.map((e) => e.techUid));
  const techMap = new Map(state.technicians.map((t) => [t.uid, t]));

  const relevantTechUids = new Set<string>();
  state.technicians.forEach((t) => {
    if (t.isActive !== false) relevantTechUids.add(t.uid);
  });
  logsByTech.forEach((_, techUid) => relevantTechUids.add(techUid));

  const involvedCount = activeInvolvedSet.size;
  const avgCountPerTech = involvedCount > 0 ? round1(totalEvents / involvedCount) : 0;
  const avgHoursPerTech = involvedCount > 0 ? round1(totalHours / involvedCount) : 0;

  const tempRows: TechOvertimeYearlyRow[] = [];

  relevantTechUids.forEach((techUid) => {
    const tech = techMap.get(techUid);
    const entries = logsByTech.get(techUid) || [];
    const valid = entries.filter((e) => e.status !== 'Dibatalkan');
    const cancelledCount = entries.length - valid.length;

    const saturdayEntries = valid.filter((e) => e.dayType === 'Sabtu');
    const sundayEntries = valid.filter((e) => e.dayType === 'Minggu');

    const totalTechHours = round1(valid.reduce((s, e) => s + (e.durationHours || 0), 0));
    const saturdayHours = round1(saturdayEntries.reduce((s, e) => s + (e.durationHours || 0), 0));
    const sundayHours = round1(sundayEntries.reduce((s, e) => s + (e.durationHours || 0), 0));

    const monthlyCounts = Array.from({ length: 12 }, () => 0);
    const monthlyHours = Array.from({ length: 12 }, () => 0);
    valid.forEach((e) => {
      const m = parseInt(String(e.date || '').slice(5, 7), 10) - 1;
      if (m >= 0 && m < 12) {
        monthlyCounts[m] += 1;
        monthlyHours[m] = round1(monthlyHours[m] + (e.durationHours || 0));
      }
    });

    const reasons: string[] = [];
    if (valid.length >= thresholdCount) {
      reasons.push(`Frekuensi ${valid.length}× melebihi batas kajian (${thresholdCount}×/thn)`);
    }
    if (totalTechHours >= thresholdHours) {
      reasons.push(`Total ${totalTechHours} jam melebihi batas kajian (${thresholdHours} jam/thn)`);
    }
    if (
      avgCountPerTech > 0 &&
      valid.length >= Math.max(3, Math.ceil(avgCountPerTech * 1.6)) &&
      valid.length > avgCountPerTech + 1.5
    ) {
      reasons.push(`Jauh di atas rata-rata tim (${avgCountPerTech}×)`);
    }

    let reviewStatus: OvertimeReviewStatus = 'normal';
    let reviewReason = valid.length === 0 ? 'Belum ada catatan lembur' : 'Dalam batas wajar';

    if (reasons.length > 0) {
      reviewStatus = 'perlu_dikaji';
      reviewReason = reasons.join('; ');
    } else if (
      valid.length >= Math.max(2, Math.ceil(thresholdCount * 0.7)) ||
      totalTechHours >= Math.max(12, Math.ceil(thresholdHours * 0.7))
    ) {
      reviewStatus = 'pantau';
      reviewReason = 'Mendekati ambang batas kajian tahunan';
    }

    tempRows.push({
      techUid,
      empId: tech?.empId || '-',
      techName: tech?.name || '(Teknisi Dihapus)',
      role: tech?.role || 'technician',
      homeBuilding: tech?.homeBuilding || '-',
      isActive: tech ? tech.isActive !== false : false,
      totalCount: valid.length,
      saturdayCount: saturdayEntries.length,
      sundayCount: sundayEntries.length,
      totalHours: totalTechHours,
      saturdayHours,
      sundayHours,
      cancelledCount,
      monthlyCounts,
      monthlyHours,
      entries,
      reviewStatus,
      reviewReason,
    });
  });

  const statusRank: Record<OvertimeReviewStatus, number> = {
    perlu_dikaji: 0,
    pantau: 1,
    normal: 2,
  };

  tempRows.sort(
    (a, b) =>
      statusRank[a.reviewStatus] - statusRank[b.reviewStatus] ||
      b.totalCount - a.totalCount ||
      b.totalHours - a.totalHours ||
      a.techName.localeCompare(b.techName)
  );

  const reviewTargets = tempRows.filter((r) => r.reviewStatus === 'perlu_dikaji');
  const watchTechCount = tempRows.filter((r) => r.reviewStatus === 'pantau').length;

  return {
    year,
    thresholdCount,
    thresholdHours,
    kpi: {
      totalEvents,
      totalHours,
      saturdayEvents,
      sundayEvents,
      involvedTechCount: involvedCount,
      reviewTechCount: reviewTargets.length,
      watchTechCount,
      avgCountPerTech,
      avgHoursPerTech,
    },
    techRows: tempRows,
    reviewTargets,
    yearEntries,
  };
}

export async function exportOvertimeToExcel(
  analysis: YearlyOvertimeAnalysis,
  entriesToExport: OvertimeLogEntry[],
  state: AppState
): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const wsSummary = wb.addWorksheet(`Analisa Lembur ${analysis.year}`);

  wsSummary.addRow([
    'Peringkat',
    'ID',
    'Nama Teknisi',
    'Peran',
    'Gedung Utama',
    'Total Lembur',
    'Sabtu',
    'Minggu',
    'Total Jam',
    'Status Kajian',
    'Catatan Evaluasi',
    ...MONTH_SHORT_ID,
  ]);

  const h1 = wsSummary.getRow(1);
  h1.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h1.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  });

  analysis.techRows.forEach((row, idx) => {
    const statusLabel =
      row.reviewStatus === 'perlu_dikaji'
        ? 'PERLU DIKAJI'
        : row.reviewStatus === 'pantau'
          ? 'Pantau'
          : 'Normal';
    const r = wsSummary.addRow([
      idx + 1,
      row.empId,
      row.techName,
      row.role === 'leader' ? 'Leader' : 'Teknisi',
      row.homeBuilding === 'ALL' ? 'Semua Gedung' : row.homeBuilding,
      row.totalCount,
      row.saturdayCount,
      row.sundayCount,
      row.totalHours,
      statusLabel,
      row.reviewReason,
      ...row.monthlyCounts,
    ]);
    if (row.reviewStatus === 'perlu_dikaji') {
      r.getCell(10).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      r.getCell(10).font = { bold: true, color: { argb: 'FF991B1B' } };
    } else if (row.reviewStatus === 'pantau') {
      r.getCell(10).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      r.getCell(10).font = { bold: true, color: { argb: 'FF92400E' } };
    }
  });

  wsSummary.columns = [
    { width: 10 },
    { width: 11 },
    { width: 22 },
    { width: 10 },
    { width: 14 },
    { width: 13 },
    { width: 9 },
    { width: 9 },
    { width: 11 },
    { width: 15 },
    { width: 38 },
    ...MONTH_SHORT_ID.map(() => ({ width: 6 })),
  ];

  const wsLog = wb.addWorksheet(`Log Lembur ${analysis.year}`);
  wsLog.addRow([
    'Tanggal',
    'Hari',
    'Week',
    'ID',
    'Nama Teknisi',
    'Gedung',
    'Bagian',
    'Jam Mulai',
    'Jam Selesai',
    'Durasi (Jam)',
    'Keperluan / Pekerjaan',
    'Status',
    'Catatan',
  ]);
  const h2 = wsLog.getRow(1);
  h2.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  h2.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  });

  entriesToExport.forEach((entry) => {
    const tech = state.technicians.find((t) => t.uid === entry.techUid);
    const dept = state.departments.find((d) => d.id === entry.deptId);
    wsLog.addRow([
      formatDateID(entry.date),
      entry.dayType,
      `W#${entry.weekNumber}/${entry.year}`,
      tech?.empId || '-',
      tech?.name || '-',
      entry.building || dept?.building || '-',
      dept?.name || 'Umum / Lintas Bagian',
      entry.startTime,
      entry.endTime,
      entry.durationHours,
      entry.reason || '-',
      entry.status,
      entry.note || '-',
    ]);
  });

  wsLog.columns = [
    { width: 14 },
    { width: 10 },
    { width: 13 },
    { width: 11 },
    { width: 22 },
    { width: 13 },
    { width: 20 },
    { width: 11 },
    { width: 11 },
    { width: 13 },
    { width: 28 },
    { width: 12 },
    { width: 28 },
  ];

  sanitizeWorksheetStrings(wsSummary);
  sanitizeWorksheetStrings(wsLog);

  const filename = `Log_Analisa_Lembur_Teknisi_${analysis.year}.xlsx`;
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, filename);
  return filename;
}
