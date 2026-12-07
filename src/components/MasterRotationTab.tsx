import React, { useState } from 'react';
import { Lock, Plus, Trash2, Unlock } from 'lucide-react';
import type {
  AppState,
  Department,
  PlacementMode,
  PriorityTier,
  RotationDirection,
  ShiftDefinition,
  Technician,
  TechPlacement,
  TechRole,
} from '../types/schedule';
import { uid } from '../utils/dates';
import {
  formatCompactShiftLabel,
  formatLogicalSlotLabel,
  getBuildingGroups,
  getDepartmentsGroupedOrder,
  getDeptTechPlacementsSorted,
  getEffectiveAssignments,
  isDeptActive,
  isNonShiftObj,
  isShift1Obj,
  isShift2Obj,
  isShift3Obj,
} from '../utils/scheduler';
import { Modal } from './Modal';
import { WeekNavigator } from './WeekNavigator';

export type MasterSubTab = 'rotation' | 'tech' | 'dept' | 'shift' | 'skills';

interface MasterRotationTabProps {
  state: AppState;
  dashboardWeek: number;
  dashboardYear: number;
  activeSubTab?: MasterSubTab;
  onChangeSubTab?: (next: MasterSubTab) => void;
  onSaveState: (next: AppState) => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const MasterRotationTab: React.FC<MasterRotationTabProps> = ({
  state,
  dashboardWeek,
  dashboardYear,
  activeSubTab,
  onChangeSubTab,
  onSaveState,
  onNotify,
}) => {
  const [localSubTab, setLocalSubTab] = useState<MasterSubTab>('rotation');
  const subTab = activeSubTab ?? localSubTab;
  const setSubTab = (next: MasterSubTab) => {
    if (onChangeSubTab) onChangeSubTab(next);
    else setLocalSubTab(next);
  };

  // Independent week navigators per table, initialized to Dashboard week upon menu entry
  const [rotNav, setRotNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [techNav, setTechNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [bldgNav, setBldgNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [deptNav, setDeptNav] = useState({ week: dashboardWeek, year: dashboardYear });
  const [shiftNav, setShiftNav] = useState({ week: dashboardWeek, year: dashboardYear });

  // Tech filters & modal
  const [techSearch, setTechSearch] = useState('');
  const [techFilterBldg, setTechFilterBldg] = useState('');
  const [techModalOpen, setTechModalOpen] = useState(false);
  const [editTech, setEditTech] = useState<Technician | null>(null);
  const [tEmpId, setTEmpId] = useState('');
  const [tName, setTName] = useState('');
  const [tLevel, setTLevel] = useState('Middle');
  const [tRole, setTRole] = useState<TechRole>('technician');
  const [tHomeBldg, setTHomeBldg] = useState('Gedung A');
  const [tMode, setTMode] = useState<PlacementMode>('regular');
  const [tFixedDept, setTFixedDept] = useState('');
  const [tFixedShift, setTFixedShift] = useState('');
  const [tSpec, setTSpec] = useState('Mekanik');
  const [tSkills, setTSkills] = useState<string[]>([]);
  const [tPlacements, setTPlacements] = useState<TechPlacement[]>([]);
  const [tActive, setTActive] = useState(true);
  const [customSkillInput, setCustomSkillInput] = useState('');

  // Dept modal
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editDept, setEditDept] = useState<Department | null>(null);
  const [dBldg, setDBldg] = useState('Gedung A');
  const [dName, setDName] = useState('');
  const [dDesc, setDDesc] = useState('');
  const [dActive, setDActive] = useState(true);
  const [dFixed, setDFixed] = useState(false);
  const [dTier, setDTier] = useState<PriorityTier>('normal');
  const [dIndependent, setDIndependent] = useState(false);

  // Shift modal
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [editShift, setEditShift] = useState<ShiftDefinition | null>(null);
  const [sCode, setSCode] = useState('');
  const [sGroup, setSGroup] = useState('Shift 1');
  const [sName, setSName] = useState('');
  const [sStart, setSStart] = useState('07:00');
  const [sEnd, setSEnd] = useState('15:30');
  const [sColor, setSColor] = useState('#2563eb');

  // Skill Category
  const [newSkillCat, setNewSkillCat] = useState('');

  const buildings = [...new Set(state.departments.map((d) => d.building).filter(Boolean))];
  const skillCategories = Object.keys(state.skillCategories || {});
  const availableYears = [...new Set([...state.history.map((h) => h.year), dashboardYear])].sort((a, b) => a - b);

  /* --- ROTATION ACTIONS --- */
  const toggleDeptLock = (deptId: string) => {
    const cur = state.deptLocks[deptId] !== false;
    onSaveState({ ...state, deptLocks: { ...state.deptLocks, [deptId]: !cur } });
  };

  const setAllLocks = (locked: boolean) => {
    const next = { ...state.deptLocks };
    state.departments.forEach((d) => {
      next[d.id] = locked;
    });
    onSaveState({ ...state, deptLocks: next });
  };

  const changeTechDeptPriority = (deptId: string, techUid: string, priority: 1 | 2 | 3) => {
    if (state.deptLocks[deptId] !== false) return;
    const nextTechs = state.technicians.map((t) => {
      if (t.uid !== techUid) return t;
      return {
        ...t,
        placements: t.placements.map((p) => (p.deptId === deptId ? { ...p, priority } : p)),
      };
    });
    onSaveState({ ...state, technicians: nextTechs });
  };

  const moveTechOrder = (deptId: string, techUid: string, delta: -1 | 1) => {
    if (state.deptLocks[deptId] !== false) return;
    const items = getDeptTechPlacementsSorted(deptId, state, true);
    const i = items.findIndex((x) => x.tech.uid === techUid);
    const ti = i + delta;
    if (i === -1 || ti < 0 || ti >= items.length) return;
    if (
      items[i].isCrossBuilding !== items[ti].isCrossBuilding ||
      items[i].effectivePriority !== items[ti].effectivePriority ||
      items[i].isFixed
    ) {
      return;
    }
    const reordered = [...items];
    const tmp = reordered[i];
    reordered[i] = reordered[ti];
    reordered[ti] = tmp;

    const orderMap = new Map<string, number>();
    reordered.forEach((it, idx) => {
      if (!it.isFixed) orderMap.set(it.tech.uid, idx + 1);
    });

    const nextTechs = state.technicians.map((t) => {
      const newOrd = orderMap.get(t.uid);
      if (newOrd === undefined) return t;
      return {
        ...t,
        placements: t.placements.map((p) => (p.deptId === deptId ? { ...p, order: newOrd } : p)),
      };
    });
    onSaveState({ ...state, technicians: nextTechs });
  };

  /* --- TECH MODAL HANDLERS --- */
  const openTechModal = (tech: Technician | null) => {
    setEditTech(tech);
    if (tech) {
      setTEmpId(tech.empId);
      setTName(tech.name);
      setTLevel(tech.level);
      setTRole(tech.role || 'technician');
      setTHomeBldg(tech.homeBuilding || buildings[0] || 'ALL');
      setTMode(tech.placementMode);
      setTFixedDept(tech.fixedDeptId || state.departments[0]?.id || '');
      setTFixedShift(tech.fixedShiftId || '');
      setTSpec(tech.specialty || skillCategories[0] || 'Mekanik');
      setTSkills([...(tech.skills || [])]);
      setTPlacements(JSON.parse(JSON.stringify(tech.placements || [])));
      setTActive(tech.isActive !== false);
    } else {
      setTEmpId(`TEK-${String(state.technicians.length + 1).padStart(3, '0')}`);
      setTName('');
      setTLevel('Middle');
      setTRole('technician');
      setTHomeBldg(buildings[0] || 'ALL');
      setTMode('regular');
      setTFixedDept(state.departments[0]?.id || '');
      setTFixedShift('');
      setTSpec(skillCategories[0] || 'Mekanik');
      setTSkills([]);
      setTPlacements([]);
      setTActive(true);
    }
    setCustomSkillInput('');
    setTechModalOpen(true);
  };

  const handleSaveTech = () => {
    if (!tEmpId.trim() || !tName.trim()) {
      onNotify('ID dan Nama teknisi wajib diisi.', 'error');
      return;
    }
    if (tMode === 'regular' && tPlacements.length === 0) {
      onNotify('Pilih minimal 1 bagian produksi atau ubah mode ke Flexible.', 'error');
      return;
    }
    const cleanPlacements: TechPlacement[] =
      tMode === 'regular'
        ? tPlacements.map((p) => {
            const d = state.departments.find((x) => x.id === p.deptId);
            const isCross = d && tHomeBldg && tHomeBldg !== 'ALL' && d.building !== tHomeBldg;
            return {
              deptId: p.deptId,
              priority: isCross ? 3 : p.priority || 1,
              order: p.order || 99,
            };
          })
        : tMode === 'fixed'
        ? [{ deptId: tFixedDept, priority: 1, order: 0 }]
        : [];

    const payload: Technician = {
      uid: editTech?.uid || uid('t'),
      empId: tEmpId.trim(),
      name: tName.trim(),
      level: tLevel.trim() || 'Middle',
      role: tRole,
      isActive: tActive,
      homeBuilding: tHomeBldg,
      placementMode: tMode,
      fixedDeptId: tMode === 'fixed' ? tFixedDept : '',
      fixedShiftId: tMode === 'fixed' ? tFixedShift : '',
      specialty: tSpec,
      skills: tSkills,
      placements: cleanPlacements,
    };

    const nextTechs = editTech
      ? state.technicians.map((t) => (t.uid === editTech.uid ? payload : t))
      : [...state.technicians, payload];
    onSaveState({ ...state, technicians: nextTechs });
    setTechModalOpen(false);
    onNotify('Data teknisi disimpan.', 'success');
  };

  /* --- DEPT HANDLERS --- */
  const openDeptModal = (dept: Department | null) => {
    setEditDept(dept);
    if (dept) {
      setDBldg(dept.building);
      setDName(dept.name);
      setDDesc(dept.desc || '');
      setDActive(dept.isActive !== false);
      setDFixed(Boolean(dept.isFixedNoRotation));
      setDTier(dept.priorityTier || 'normal');
      setDIndependent(Boolean(dept.isIndependentTech));
    } else {
      setDBldg(buildings[0] || 'Gedung A');
      setDName('');
      setDDesc('');
      setDActive(true);
      setDFixed(false);
      setDTier('normal');
      setDIndependent(false);
    }
    setDeptModalOpen(true);
  };

  const handleSaveDept = () => {
    if (!dName.trim()) {
      onNotify('Nama bagian produksi wajib diisi.', 'error');
      return;
    }
    const bName = dBldg.trim() || 'Gedung A';
    const nextBs = { ...state.buildingSettings };
    if (!nextBs[bName]) {
      nextBs[bName] = { isActive: true, mergeSchedule: false, minTech: 1, maxTech: null, priorityTier: dTier };
    }

    if (editDept) {
      const nextDepts = state.departments.map((d) =>
        d.id === editDept.id
          ? {
              ...d,
              building: bName,
              name: dName.trim(),
              desc: dDesc.trim(),
              isActive: dActive,
              isFixedNoRotation: dFixed,
              priorityTier: dTier,
              useCustomMinMax: false,
              minTech: null,
              maxTech: null,
              isIndependentTech: dIndependent,
            }
          : d
      );
      onSaveState({ ...state, departments: nextDepts, buildingSettings: nextBs });
    } else {
      const nid = uid('dept');
      const nextDepts: Department[] = [
        ...state.departments,
        {
          id: nid,
          building: bName,
          name: dName.trim(),
          desc: dDesc.trim(),
          order: state.departments.length + 1,
          isActive: dActive,
          isFixedNoRotation: dFixed,
          priorityTier: dTier,
          useCustomMinMax: false,
          minTech: null,
          maxTech: null,
          isIndependentTech: dIndependent,
        },
      ];
      onSaveState({
        ...state,
        departments: nextDepts,
        buildingSettings: nextBs,
        deptLocks: { ...state.deptLocks, [nid]: true },
      });
    }
    setDeptModalOpen(false);
    onNotify('Data bagian disimpan.', 'success');
  };

  /* --- SHIFT HANDLERS --- */
  const openShiftModal = (sh: ShiftDefinition | null) => {
    setEditShift(sh);
    if (sh) {
      setSCode(sh.code);
      setSGroup(sh.shiftGroup);
      setSName(sh.name);
      setSStart(sh.start);
      setSEnd(sh.end);
      setSColor(sh.color || '#2563eb');
    } else {
      setSCode('');
      setSGroup('Shift 1');
      setSName('');
      setSStart('07:00');
      setSEnd('15:30');
      setSColor('#2563eb');
    }
    setShiftModalOpen(true);
  };

  const handleSaveShift = () => {
    if (!sCode.trim() || !sName.trim()) {
      onNotify('Kode dan Nama Jam Kerja wajib diisi.', 'error');
      return;
    }
    if (editShift) {
      const nextShifts = state.shifts.map((s) =>
        s.id === editShift.id
          ? { ...s, code: sCode.trim(), shiftGroup: sGroup.trim() || sName.trim(), name: sName.trim(), start: sStart, end: sEnd, color: sColor }
          : s
      );
      onSaveState({ ...state, shifts: nextShifts });
    } else {
      onSaveState({
        ...state,
        shifts: [
          ...state.shifts,
          { id: uid('sh'), code: sCode.trim(), shiftGroup: sGroup.trim() || sName.trim(), name: sName.trim(), start: sStart, end: sEnd, color: sColor, isActive: true },
        ],
      });
    }
    setShiftModalOpen(false);
    onNotify('Jam kerja disimpan.', 'success');
  };

  const filteredTechs = state.technicians
    .filter((t) => {
      if (techSearch.trim()) {
        const q = techSearch.toLowerCase();
        if (!t.name.toLowerCase().includes(q) && !t.empId.toLowerCase().includes(q)) return false;
      }
      if (techFilterBldg && t.homeBuilding !== techFilterBldg) return false;
      return true;
    })
    .sort((a, b) => (a.role === 'leader' ? -1 : b.role === 'leader' ? 1 : a.empId.localeCompare(b.empId)));

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3.5 mb-5">
        {(
          [
            ['rotation', 'Urutan Rotasi'],
            ['tech', `Master Teknisi (${state.technicians.length})`],
            ['dept', 'Gedung & Bagian Prioritas'],
            ['shift', 'Jam Kerja & Rentang Mingguan'],
            ['skills', 'Master Keterampilan'],
          ] as [MasterSubTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              subTab === key
                ? 'bg-blue-800 text-white'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. ROTATION TAB */}
      {subTab === 'rotation' && (() => {
        const refSchedule =
          state.history.find((h) => h.weekNumber === rotNav.week && h.year === rotNav.year) || null;
        const refEff = refSchedule ? getEffectiveAssignments(refSchedule) : [];

        const predictNextVirtual = (v?: string, rank?: number, total?: number) => {
          if (!v || v === '-') return '-';
          if (state.rotationDirection === 'backward') {
            if (v === 'shift3') return 'Shift 2';
            if (v === 'shift2') return 'Shift 1 (1)';
            if (v === 'shift1') {
              if (total && total > 1 && rank && rank < total) {
                return `Shift 1 (${rank + 1})`;
              }
              return 'Shift 3 / Non-Shift';
            }
            if (v === 'nonshift') return 'Shift 3 / Non-Shift';
          } else {
            if (v === 'shift1') {
              if (total && total > 1 && rank && rank > 1) {
                return `Shift 1 (${rank - 1})`;
              }
              return 'Shift 2';
            }
            if (v === 'shift2') return 'Shift 3';
            if (v === 'shift3') return 'Shift 1 (akhir) / Non-Shift';
            if (v === 'nonshift') return 'Shift 1 / Shift 3';
          }
          return '-';
        };

        const getTechWeekStatus = (techUid: string) => {
          if (!refSchedule) {
            return { actual: 'Belum tersimpan', virtual: '-', nextVirtual: '-', deptsText: '-', diverged: false };
          }
          const sp = (refSchedule.specialAssignments || []).find((sa) => sa.techUid === techUid);
          if (sp?.kind === 'leave') {
            return {
              actual: `Cuti / Izin (${sp.leaveReason || 'Off'})`,
              virtual: '-',
              nextVirtual: '-',
              deptsText: '-',
              diverged: false,
            };
          }
          const asgs = refEff.filter((a) => a.techUid === techUid);
          if (!asgs.length) {
            return { actual: 'Stand-by / Kosong', virtual: '-', nextVirtual: '-', deptsText: '-', diverged: false };
          }
          const shLabels = [
            ...new Set(
              asgs.map((a) => {
                if (!a.shiftId) return a.manualShiftLabel || 'Khusus';
                const sh = state.shifts.find((s) => s.id === a.shiftId);
                return sh?.shiftGroup || sh?.name || '-';
              })
            ),
          ];
          const primaryAsg = asgs[0];
          const primarySh = primaryAsg.shiftId ? state.shifts.find((s) => s.id === primaryAsg.shiftId) : null;
          const inferredLogical =
            primaryAsg.logicalShiftGroup ||
            (isShift3Obj(primarySh)
              ? 'shift3'
              : isShift2Obj(primarySh)
              ? 'shift2'
              : isShift1Obj(primarySh)
              ? 'shift1'
              : isNonShiftObj(primarySh)
              ? 'nonshift'
              : undefined);
          const slotRank = primaryAsg.logicalSlotRank;
          const slotTotal = primaryAsg.logicalSlotTotal;
          const actualGrpNorm = (primarySh?.shiftGroup || primarySh?.name || '').toLowerCase().replace(/\s+/g, '');
          const diverged = Boolean(inferredLogical && actualGrpNorm && inferredLogical !== actualGrpNorm);
          const deptNames = [
            ...new Set(
              asgs.map((a) => {
                if (a.isMergedBuildingSlot) return `${a.buildingName} (Gabungan)`;
                return state.departments.find((d) => d.id === a.deptId)?.name || '-';
              })
            ),
          ];
          const virtualLabel = inferredLogical
            ? formatLogicalSlotLabel(inferredLogical, slotRank, slotTotal)
            : '-';
          return {
            actual: shLabels.join(', '),
            virtual: virtualLabel,
            nextVirtual: predictNextVirtual(inferredLogical, slotRank, slotTotal),
            deptsText: deptNames.join(', '),
            diverged,
          };
        };

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Skala Prioritas, Arah &amp; Urutan Rotasi Teknisi</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Rotasi mengikuti urutan virtual minggu sebelumnya termasuk peringkat pada shift yang sama (mis. Shift 1 (1), Shift 1 (2)). Teknisi/Leader Flexible hanya mengisi kekosongan atau backup.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={state.rotationDirection}
                  onChange={(e) => {
                    onSaveState({ ...state, rotationDirection: e.target.value as RotationDirection });
                    onNotify(`Arah rotasi diubah ke ${e.target.value === 'forward' ? 'Maju' : 'Mundur'}.`, 'success');
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold"
                >
                  <option value="forward">Arah Rotasi: Maju (Shift 1 → 2 → 3)</option>
                  <option value="backward">Arah Rotasi: Mundur (Shift 3 → 2 → 1)</option>
                </select>
                <button
                  type="button"
                  onClick={() => setAllLocks(true)}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Kunci Semua
                </button>
                <button
                  type="button"
                  onClick={() => setAllLocks(false)}
                  className="rounded-lg bg-blue-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-900"
                >
                  Buka Semua
                </button>
              </div>
            </div>

            {/* Virtual Rotation Monitor Table */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-bold text-blue-950">
                    Posisi Rotasi Virtual Teknisi — W#{rotNav.week}/{rotNav.year}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Menampilkan shift aktual di lapangan, urutan rotasi virtual pada shift yang sama (Shift 1 (1), Shift 1 (2), dst.), dan arah pergeseran minggu berikutnya.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <WeekNavigator
                    week={rotNav.week}
                    year={rotNav.year}
                    onChange={setRotNav}
                    dashboardWeek={dashboardWeek}
                    dashboardYear={dashboardYear}
                    availableYears={availableYears}
                    hasSavedSchedule={Boolean(refSchedule)}
                  />
                  <span className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                    Mode: {state.rotationDirection === 'backward' ? 'Mundur (3 → 2 → 1)' : 'Maju (1 → 2 → 3)'}
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <th className="border border-slate-700 px-3 py-2 text-left">Gedung</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Teknisi</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Bagian Ditangani</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Shift Aktual</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Posisi Rotasi Virtual</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Arah Minggu Depan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.technicians
                      .filter((t) => t.isActive !== false)
                      .sort((a, b) => a.homeBuilding.localeCompare(b.homeBuilding) || a.empId.localeCompare(b.empId))
                      .map((t) => {
                        const st = getTechWeekStatus(t.uid);
                        return (
                          <tr key={t.uid} className="hover:bg-slate-50">
                            <td className="border border-slate-200 px-3 py-1.5 font-semibold text-slate-700">
                              {t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding}
                            </td>
                            <td className="border border-slate-200 px-3 py-1.5">
                              <span className="font-bold text-slate-900">{t.name}</span>{' '}
                              <span className="font-mono-data text-[10px] text-slate-400">({t.empId})</span>
                            </td>
                            <td className="border border-slate-200 px-3 py-1.5 text-slate-700">{st.deptsText}</td>
                            <td className="border border-slate-200 px-3 py-1.5 font-semibold text-blue-950">{st.actual}</td>
                            <td className="border border-slate-200 px-3 py-1.5">
                              {st.virtual === '-' ? (
                                <span className="text-slate-400">-</span>
                              ) : (
                                <span
                                  className={`inline-block rounded px-2 py-0.5 text-[11px] font-bold ${
                                    st.diverged
                                      ? 'border border-amber-300 bg-amber-50 text-amber-900'
                                      : 'border border-slate-200 bg-slate-100 text-slate-800'
                                  }`}
                                >
                                  {st.virtual}
                                  {st.diverged ? ' (Virtual)' : ''}
                                </span>
                              )}
                            </td>
                            <td className="border border-slate-200 px-3 py-1.5 text-slate-600 font-medium">
                              {st.nextVirtual}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {getDepartmentsGroupedOrder(state, false).map((dept) => {
                const items = getDeptTechPlacementsSorted(dept.id, state, true);
                const locked = state.deptLocks[dept.id] !== false;
                const inactive = !isDeptActive(dept, state);

                return (
                  <div
                    key={dept.id}
                    className={`rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col gap-3 ${
                      inactive ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 border-b border-dashed border-slate-300 pb-2.5">
                      <div>
                        <div className="text-[11px] font-bold text-slate-500">
                          {dept.building}
                          {dept.priorityTier === 'critical' && (
                            <span className="ml-1.5 text-amber-700">· Prioritas Kritis</span>
                          )}
                          {dept.isIndependentTech && (
                            <span className="ml-1.5 text-blue-700">· Independen</span>
                          )}
                          {dept.isFixedNoRotation && <span className="ml-1.5 text-violet-700">· Fix Non-Rotasi</span>}
                        </div>
                        <h3 className="text-sm font-bold text-blue-950">{dept.name}</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleDeptLock(dept.id)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                          locked
                            ? 'border-slate-300 bg-white text-slate-700'
                            : 'border-amber-300 bg-amber-100 text-amber-900'
                        }`}
                        title={locked ? 'Buka kunci urutan' : 'Kunci urutan'}
                      >
                        {locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      {items.length === 0 ? (
                        <p className="text-xs text-slate-500 italic">
                          Belum ada teknisi reguler/fix terdaftar pada bagian ini.
                        </p>
                      ) : (
                        items.map((it, idx) => {
                          const prev = idx > 0 ? items[idx - 1] : null;
                          const next = idx < items.length - 1 ? items[idx + 1] : null;
                          const canUp =
                            !locked &&
                            !it.isFixed &&
                            Boolean(prev) &&
                            prev!.isCrossBuilding === it.isCrossBuilding &&
                            prev!.effectivePriority === it.effectivePriority &&
                            !prev!.isFixed;
                          const canDn =
                            !locked &&
                            !it.isFixed &&
                            Boolean(next) &&
                            next!.isCrossBuilding === it.isCrossBuilding &&
                            next!.effectivePriority === it.effectivePriority &&
                            !next!.isFixed;
                          const st = getTechWeekStatus(it.tech.uid);

                          return (
                            <div
                              key={it.tech.uid}
                              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                                it.isCrossBuilding ? 'border-dashed border-slate-300 bg-slate-50' : 'border-slate-200 bg-white'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded text-[11px] font-bold text-white font-mono-data ${
                                    it.isCrossBuilding ? 'bg-slate-500' : 'bg-blue-950'
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 truncate">{it.tech.name}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {it.tech.specialty} · {it.tech.level}
                                    {it.isCrossBuilding ? ` · Lintas (${it.tech.homeBuilding})` : ''}
                                  </div>
                                  {refSchedule && (
                                    <div className="text-[10px] font-semibold text-blue-800 mt-0.5">
                                      W#{refSchedule.weekNumber}: {st.actual}
                                      {st.virtual !== '-' ? ` · Rotasi Virtual: ${st.virtual}` : ''}
                                    </div>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {it.isFixed ? (
                                  <span className="text-[11px] font-semibold text-violet-700 px-1.5">Fix</span>
                                ) : it.isCrossBuilding ? (
                                  <span className="text-[11px] font-semibold text-slate-500 px-1.5">Lintas</span>
                                ) : (
                                  <select
                                    disabled={locked}
                                    value={it.placement.priority}
                                    onChange={(e) =>
                                      changeTechDeptPriority(
                                        dept.id,
                                        it.tech.uid,
                                        parseInt(e.target.value, 10) as 1 | 2 | 3
                                      )
                                    }
                                    className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] font-semibold"
                                  >
                                    <option value={1}>P1</option>
                                    <option value={2}>P2</option>
                                    <option value={3}>P3</option>
                                  </select>
                                )}
                                <button
                                  type="button"
                                  disabled={!canUp}
                                  onClick={() => moveTechOrder(dept.id, it.tech.uid, -1)}
                                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-30"
                                >
                                  ▲
                                </button>
                                <button
                                  type="button"
                                  disabled={!canDn}
                                  onClick={() => moveTechOrder(dept.id, it.tech.uid, 1)}
                                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-30"
                                >
                                  ▼
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* 2. TECHNICIANS TAB */}
      {subTab === 'tech' && (() => {
        const techWeekSch =
          state.history.find((h) => h.weekNumber === techNav.week && h.year === techNav.year) || null;
        const techWeekEff = techWeekSch ? getEffectiveAssignments(techWeekSch) : [];

        const getTechNavStatus = (techUid: string) => {
          if (!techWeekSch) return 'Belum tersimpan';
          const sp = (techWeekSch.specialAssignments || []).find((sa) => sa.techUid === techUid);
          if (sp?.kind === 'leave') return `Cuti (${sp.leaveReason || 'Off'})`;
          const asgs = techWeekEff.filter((a) => a.techUid === techUid);
          if (!asgs.length) return 'Stand-by / Kosong';
          const shNames = [
            ...new Set(
              asgs.map((a) => {
                if (!a.shiftId) return a.manualShiftLabel || 'Khusus';
                const sh = state.shifts.find((s) => s.id === a.shiftId);
                return sh?.shiftGroup || sh?.name || '-';
              })
            ),
          ];
          const rankSuffix =
            asgs[0].logicalShiftGroup && asgs[0].logicalSlotTotal && asgs[0].logicalSlotTotal > 1
              ? ` (${formatLogicalSlotLabel(asgs[0].logicalShiftGroup, asgs[0].logicalSlotRank, asgs[0].logicalSlotTotal)})`
              : '';
          const locNames = [
            ...new Set(
              asgs.map((a) =>
                a.isMergedBuildingSlot
                  ? `${a.buildingName} (Gabung)`
                  : state.departments.find((d) => d.id === a.deptId)?.name || '-'
              )
            ),
          ];
          return `${shNames.join(', ')}${rankSuffix} · ${locNames.join(', ')}`;
        };

        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Daftar Teknisi &amp; Leader</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mendukung peran Teknisi maupun Leader Flexible lintas seluruh gedung.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <WeekNavigator
                  week={techNav.week}
                  year={techNav.year}
                  onChange={setTechNav}
                  dashboardWeek={dashboardWeek}
                  dashboardYear={dashboardYear}
                  availableYears={availableYears}
                  hasSavedSchedule={Boolean(techWeekSch)}
                />
                <button
                  type="button"
                  onClick={() => openTechModal(null)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Tambah Teknisi
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <input
                type="text"
                value={techSearch}
                onChange={(e) => setTechSearch(e.target.value)}
                placeholder="Cari nama atau ID..."
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                value={techFilterBldg}
                onChange={(e) => setTechFilterBldg(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="">Semua Gedung</option>
                <option value="ALL">Semua Gedung (Leader / Netral)</option>
                {buildings.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setTechSearch('');
                  setTechFilterBldg('');
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Reset Filter
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-xs bg-white">
                <thead>
                  <tr className="bg-blue-950 text-white">
                    <th className="border border-slate-700 px-3 py-2 text-center w-14">Aktif</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">ID</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Nama &amp; Peran</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Spesialisasi &amp; Skill</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Gedung Utama</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Mode &amp; Penempatan</th>
                    <th className="border border-slate-700 px-3 py-2 text-left">Status W#{techNav.week}/{techNav.year}</th>
                    <th className="border border-slate-700 px-3 py-2 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTechs.map((t) => {
                    const act = t.isActive !== false;
                    return (
                      <tr key={t.uid} className={act ? 'hover:bg-slate-50' : 'bg-slate-50 opacity-60'}>
                        <td className="border border-slate-200 px-3 py-2 text-center">
                          <input
                            type="checkbox"
                            checked={act}
                            onChange={(e) => {
                              const nextTechs = state.technicians.map((x) =>
                                x.uid === t.uid ? { ...x, isActive: e.target.checked } : x
                              );
                              onSaveState({ ...state, technicians: nextTechs });
                            }}
                            className="h-4 w-4 accent-emerald-600 cursor-pointer"
                          />
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-mono-data font-bold">{t.empId}</td>
                        <td className="border border-slate-200 px-3 py-2">
                          <div className="font-bold text-slate-900">{t.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {t.role === 'leader' ? 'Leader (Atur Semua Teknisi)' : 'Teknisi'} · {t.level}
                          </div>
                        </td>
                        <td className="border border-slate-200 px-3 py-2">
                          <div className="font-semibold text-slate-800">{t.specialty}</div>
                          <div className="text-[11px] text-slate-500">{t.skills.join(', ') || '-'}</div>
                        </td>
                        <td className="border border-slate-200 px-3 py-2 font-semibold">
                          {t.homeBuilding === 'ALL' ? 'Semua Gedung' : t.homeBuilding}
                        </td>
                        <td className="border border-slate-200 px-3 py-2">
                          {t.placementMode === 'flexible' ? (
                            <span className="font-semibold text-blue-800">Flexible (Konfirmasi / Leader)</span>
                          ) : t.placementMode === 'fixed' ? (
                            <span className="font-semibold text-violet-800">
                              Fix: {state.departments.find((d) => d.id === t.fixedDeptId)?.name || '-'}
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              {t.placements.map((p) => {
                                const d = state.departments.find((x) => x.id === p.deptId);
                                if (!d) return null;
                                const isCross = t.homeBuilding !== 'ALL' && d.building !== t.homeBuilding;
                                return (
                                  <div key={p.deptId} className="text-[11px]">
                                    <span className="font-semibold">{d.name}</span>{' '}
                                    <span className="text-slate-500">
                                      ({isCross ? `Lintas ${d.building}` : `P${p.priority}`})
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                          {act ? getTechNavStatus(t.uid) : <span className="text-slate-400">Nonaktif</span>}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openTechModal(t)}
                            className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 mr-1"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onSaveState({
                                ...state,
                                technicians: state.technicians.filter((x) => x.uid !== t.uid),
                              })
                            }
                            className="rounded p-1 text-red-600 hover:bg-red-50"
                            title="Hapus"
                          >
                            <Trash2 className="h-3.5 w-3.5 inline" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* 3. BUILDINGS & DEPARTMENTS TAB */}
      {subTab === 'dept' && (() => {
        const bldgWeekSch =
          state.history.find((h) => h.weekNumber === bldgNav.week && h.year === bldgNav.year) || null;
        const bldgWeekEff = bldgWeekSch ? getEffectiveAssignments(bldgWeekSch) : [];

        const deptWeekSch =
          state.history.find((h) => h.weekNumber === deptNav.week && h.year === deptNav.year) || null;
        const deptWeekEff = deptWeekSch ? getEffectiveAssignments(deptWeekSch) : [];

        return (
          <div className="space-y-6">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                <h2 className="text-base font-bold text-slate-900">Pengaturan per Lokasi Gedung</h2>
                <WeekNavigator
                  week={bldgNav.week}
                  year={bldgNav.year}
                  onChange={setBldgNav}
                  dashboardWeek={dashboardWeek}
                  dashboardYear={dashboardYear}
                  availableYears={availableYears}
                  hasSavedSchedule={Boolean(bldgWeekSch)}
                />
              </div>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-xs bg-white">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <th className="border border-slate-700 px-3 py-2 text-left">Lokasi Gedung</th>
                      <th className="border border-slate-700 px-3 py-2 text-center">Prioritas Gedung</th>
                      <th className="border border-slate-700 px-3 py-2 text-center">Aktif</th>
                      <th className="border border-slate-700 px-3 py-2 text-center">Gabung 1 Kolom</th>
                      <th className="border border-slate-700 px-3 py-2 text-center">Teknisi/Shift</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Bagian Aktif</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Status W#{bldgNav.week}/{bldgNav.year}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {getBuildingGroups(state, false).map(({ building, depts }) => {
                      const fallbackTier: PriorityTier = depts.some((d) => d.priorityTier === 'critical')
                        ? 'critical'
                        : depts.some((d) => d.priorityTier === 'priority')
                          ? 'priority'
                          : 'normal';
                      const bs = state.buildingSettings[building] || {
                        isActive: true,
                        mergeSchedule: false,
                        minTech: 1,
                        maxTech: null,
                        priorityTier: fallbackTier,
                      };
                      const bPriority: PriorityTier =
                        bs.priorityTier === 'critical' || bs.priorityTier === 'priority' || bs.priorityTier === 'normal'
                          ? bs.priorityTier
                          : fallbackTier;
                      const deptIds = new Set(depts.map((d) => d.id));
                      const assignedTechs = bldgWeekSch
                        ? new Set(bldgWeekEff.filter((a) => a.buildingName === building || deptIds.has(a.deptId)).map((a) => a.techUid)).size
                        : 0;
                      const activeShiftsCount = bldgWeekSch
                        ? new Set(depts.flatMap((d) => bldgWeekSch.deptSelections[d.id] || [])).size
                        : 0;

                      return (
                        <tr key={building}>
                          <td className="border border-slate-200 px-3 py-2 font-bold text-blue-950">{building}</td>
                          <td className="border border-slate-200 px-3 py-2 text-center">
                            <select
                              value={bPriority}
                              onChange={(e) =>
                                onSaveState({
                                  ...state,
                                  buildingSettings: {
                                    ...state.buildingSettings,
                                    [building]: { ...bs, priorityTier: e.target.value as PriorityTier },
                                  },
                                })
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
                            >
                              <option value="critical">Kritis</option>
                              <option value="priority">Prioritas</option>
                              <option value="normal">Reguler</option>
                            </select>
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={bs.isActive !== false}
                              onChange={(e) =>
                                onSaveState({
                                  ...state,
                                  buildingSettings: {
                                    ...state.buildingSettings,
                                    [building]: { ...bs, isActive: e.target.checked },
                                  },
                                })
                              }
                              className="h-4 w-4 accent-emerald-600"
                            />
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={bs.mergeSchedule}
                              onChange={(e) =>
                                onSaveState({
                                  ...state,
                                  buildingSettings: {
                                    ...state.buildingSettings,
                                    [building]: { ...bs, mergeSchedule: e.target.checked },
                                  },
                                })
                              }
                              className="h-4 w-4 accent-blue-700"
                            />
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-center">
                            <input
                              type="number"
                              min={1}
                              placeholder="1"
                              value={bs.minTech === null ? '' : bs.minTech}
                              onChange={(e) => {
                                const v = e.target.value === '' ? null : Math.max(1, parseInt(e.target.value, 10) || 1);
                                onSaveState({
                                  ...state,
                                  buildingSettings: {
                                    ...state.buildingSettings,
                                    [building]: { ...bs, minTech: v, maxTech: null },
                                  },
                                });
                              }}
                              className="w-16 rounded border border-slate-300 px-2 py-1 text-center font-mono-data"
                            />
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-slate-700">
                            {depts.filter((d) => d.isActive !== false).map((d) => d.name).join(' · ') || '-'}
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                            {!bldgWeekSch
                              ? 'Belum tersimpan'
                              : `${activeShiftsCount} shift aktif · ${assignedTechs} teknisi`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Daftar Bagian Produksi &amp; Tingkat Prioritas</h2>
                  <p className="text-xs text-slate-500">
                    Tandai <strong>Independen Teknisi</strong> agar teknisi bagian tsb tidak merangkap ke bagian lain pada shift sama maupun lintas gedung (kecuali teknisi kurang).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <WeekNavigator
                    week={deptNav.week}
                    year={deptNav.year}
                    onChange={setDeptNav}
                    dashboardWeek={dashboardWeek}
                    dashboardYear={dashboardYear}
                    availableYears={availableYears}
                    hasSavedSchedule={Boolean(deptWeekSch)}
                  />
                  <button
                    type="button"
                    onClick={() => openDeptModal(null)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah Bagian
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-xs bg-white">
                  <thead>
                    <tr className="bg-blue-950 text-white">
                      <th className="border border-slate-700 px-3 py-2 text-center w-14">Aktif</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Gedung</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Bagian Produksi</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Tingkat Prioritas</th>
                      <th className="border border-slate-700 px-3 py-2 text-center">Fix Non-Rotasi</th>
                      <th className="border border-slate-700 px-3 py-2 text-center">Independen Teknisi</th>
                      <th className="border border-slate-700 px-3 py-2 text-left">Status W#{deptNav.week}/{deptNav.year}</th>
                      <th className="border border-slate-700 px-3 py-2 text-center">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {getDepartmentsGroupedOrder(state, false).map((d) => {
                      const selShifts = deptWeekSch ? deptWeekSch.deptSelections[d.id] || [] : [];
                      const asgCount = deptWeekSch
                        ? new Set(deptWeekEff.filter((a) => a.deptId === d.id).map((a) => a.techUid)).size
                        : 0;
                      const shiftCodes = selShifts
                        .map((sid) => state.shifts.find((s) => s.id === sid)?.code || '?')
                        .join(', ');

                      return (
                        <tr key={d.id} className={d.isActive ? '' : 'opacity-60 bg-slate-50'}>
                          <td className="border border-slate-200 px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={d.isActive !== false}
                              onChange={(e) =>
                                onSaveState({
                                  ...state,
                                  departments: state.departments.map((x) =>
                                    x.id === d.id ? { ...x, isActive: e.target.checked } : x
                                  ),
                                })
                              }
                              className="h-4 w-4 accent-emerald-600"
                            />
                          </td>
                          <td className="border border-slate-200 px-3 py-2 font-semibold">{d.building}</td>
                          <td className="border border-slate-200 px-3 py-2 font-bold text-blue-950">{d.name}</td>
                          <td className="border border-slate-200 px-3 py-2">
                            <select
                              value={d.priorityTier}
                              onChange={(e) =>
                                onSaveState({
                                  ...state,
                                  departments: state.departments.map((x) =>
                                    x.id === d.id ? { ...x, priorityTier: e.target.value as PriorityTier } : x
                                  ),
                                })
                              }
                              className={`rounded border px-2 py-1 text-xs font-semibold ${
                                d.priorityTier === 'critical'
                                  ? 'border-amber-400 bg-amber-50 text-amber-900'
                                  : d.priorityTier === 'priority'
                                  ? 'border-blue-300 bg-blue-50 text-blue-900'
                                  : 'border-slate-300 bg-white text-slate-700'
                              }`}
                            >
                              <option value="critical">Prioritas Kritis (Wajib Terisi)</option>
                              <option value="priority">Prioritas Tinggi</option>
                              <option value="normal">Reguler</option>
                            </select>
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={d.isFixedNoRotation}
                              onChange={(e) =>
                                onSaveState({
                                  ...state,
                                  departments: state.departments.map((x) =>
                                    x.id === d.id ? { ...x, isFixedNoRotation: e.target.checked } : x
                                  ),
                                })
                              }
                              className="h-4 w-4 accent-violet-700"
                            />
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-center">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(d.isIndependentTech)}
                                onChange={(e) =>
                                  onSaveState({
                                    ...state,
                                    departments: state.departments.map((x) =>
                                      x.id === d.id ? { ...x, isIndependentTech: e.target.checked } : x
                                    ),
                                  })
                                }
                                className="h-4 w-4 accent-blue-700"
                              />
                              <span className="text-[11px] font-semibold text-slate-600">
                                {d.isIndependentTech ? 'Khusus (Non-Rangkap)' : 'Bisa Rangkap'}
                              </span>
                            </label>
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                            {!deptWeekSch
                              ? 'Belum tersimpan'
                              : selShifts.length === 0 && asgCount === 0
                              ? 'Off / Kosong'
                              : `${shiftCodes || '-'} · ${asgCount} teknisi`}
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openDeptModal(d)}
                              className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 mr-1"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (getDeptTechPlacementsSorted(d.id, state).length > 0) {
                                  onNotify('Kosongkan dulu penempatan teknisi di bagian ini.', 'error');
                                  return;
                                }
                                onSaveState({
                                  ...state,
                                  departments: state.departments.filter((x) => x.id !== d.id),
                                });
                              }}
                              className="rounded p-1 text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="h-3.5 w-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. SHIFTS & SPAN CONFIG */}
      {subTab === 'shift' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h2 className="text-sm font-bold text-slate-900 mb-3">
              Rentang Hari &amp; Waktu Mulai/Selesai Mingguan (Default)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                <div className="font-bold text-blue-950">Batas Mulai Minggu</div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={state.scheduleSpanConfig.startDayOffset}
                    onChange={(e) =>
                      onSaveState({
                        ...state,
                        scheduleSpanConfig: {
                          ...state.scheduleSpanConfig,
                          startDayOffset: parseInt(e.target.value, 10),
                        },
                      })
                    }
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    <option value={-1}>Minggu (H-1)</option>
                    <option value={0}>Senin</option>
                    <option value={1}>Selasa</option>
                    <option value={2}>Rabu</option>
                    <option value={3}>Kamis</option>
                    <option value={4}>Jumat</option>
                    <option value={5}>Sabtu</option>
                  </select>
                  <select
                    value={state.scheduleSpanConfig.startShiftId}
                    onChange={(e) => {
                      const sh = state.shifts.find((s) => s.id === e.target.value);
                      onSaveState({
                        ...state,
                        scheduleSpanConfig: {
                          ...state.scheduleSpanConfig,
                          startShiftId: e.target.value,
                          startTime: sh ? sh.start : state.scheduleSpanConfig.startTime,
                        },
                      });
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    {state.shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={state.scheduleSpanConfig.startTime}
                    onChange={(e) =>
                      onSaveState({
                        ...state,
                        scheduleSpanConfig: { ...state.scheduleSpanConfig, startTime: e.target.value },
                      })
                    }
                    className="rounded border border-slate-300 px-2 py-1.5 font-mono-data"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
                <div className="font-bold text-blue-950">Batas Selesai Minggu</div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={state.scheduleSpanConfig.endDayOffset}
                    onChange={(e) =>
                      onSaveState({
                        ...state,
                        scheduleSpanConfig: {
                          ...state.scheduleSpanConfig,
                          endDayOffset: parseInt(e.target.value, 10),
                        },
                      })
                    }
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    <option value={0}>Senin</option>
                    <option value={1}>Selasa</option>
                    <option value={2}>Rabu</option>
                    <option value={3}>Kamis</option>
                    <option value={4}>Jumat</option>
                    <option value={5}>Sabtu</option>
                    <option value={6}>Minggu (H+6)</option>
                  </select>
                  <select
                    value={state.scheduleSpanConfig.endShiftId}
                    onChange={(e) => {
                      const sh = state.shifts.find((s) => s.id === e.target.value);
                      onSaveState({
                        ...state,
                        scheduleSpanConfig: {
                          ...state.scheduleSpanConfig,
                          endShiftId: e.target.value,
                          endTime: sh ? sh.end : state.scheduleSpanConfig.endTime,
                        },
                      });
                    }}
                    className="rounded border border-slate-300 px-2 py-1.5"
                  >
                    {state.shifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="time"
                    value={state.scheduleSpanConfig.endTime}
                    onChange={(e) =>
                      onSaveState({
                        ...state,
                        scheduleSpanConfig: { ...state.scheduleSpanConfig, endTime: e.target.value },
                      })
                    }
                    className="rounded border border-slate-300 px-2 py-1.5 font-mono-data"
                  />
                </div>
              </div>
            </div>
          </div>

          {(() => {
            const shiftWeekSch =
              state.history.find((h) => h.weekNumber === shiftNav.week && h.year === shiftNav.year) || null;
            const shiftWeekEff = shiftWeekSch ? getEffectiveAssignments(shiftWeekSch) : [];

            return (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h2 className="text-base font-bold text-slate-900">Daftar Jam Kerja Fix</h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <WeekNavigator
                      week={shiftNav.week}
                      year={shiftNav.year}
                      onChange={setShiftNav}
                      dashboardWeek={dashboardWeek}
                      dashboardYear={dashboardYear}
                      availableYears={availableYears}
                      hasSavedSchedule={Boolean(shiftWeekSch)}
                    />
                    <button
                      type="button"
                      onClick={() => openShiftModal(null)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-900"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Tambah Jam Kerja
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-xs bg-white">
                    <thead>
                      <tr className="bg-blue-950 text-white">
                        <th className="border border-slate-700 px-3 py-2 text-center w-14">Aktif</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Kode</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Grup</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Nama Jam Kerja</th>
                        <th className="border border-slate-700 px-3 py-2 text-center">Mulai</th>
                        <th className="border border-slate-700 px-3 py-2 text-center">Selesai</th>
                        <th className="border border-slate-700 px-3 py-2 text-left">Pemakaian W#{shiftNav.week}/{shiftNav.year}</th>
                        <th className="border border-slate-700 px-3 py-2 text-center">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.shifts.map((s) => {
                        const deptCount = shiftWeekSch
                          ? Object.values(shiftWeekSch.deptSelections || {}).filter((arr) => (arr || []).includes(s.id)).length
                          : 0;
                        const techCount = shiftWeekSch
                          ? new Set(shiftWeekEff.filter((a) => a.shiftId === s.id).map((a) => a.techUid)).size
                          : 0;
                        return (
                          <tr key={s.id} className={s.isActive !== false ? '' : 'opacity-50'}>
                            <td className="border border-slate-200 px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                checked={s.isActive !== false}
                                onChange={(e) =>
                                  onSaveState({
                                    ...state,
                                    shifts: state.shifts.map((x) => (x.id === s.id ? { ...x, isActive: e.target.checked } : x)),
                                  })
                                }
                                className="h-4 w-4 accent-emerald-600"
                              />
                            </td>
                            <td className="border border-slate-200 px-3 py-2 font-mono-data font-bold">{s.code}</td>
                            <td className="border border-slate-200 px-3 py-2">{s.shiftGroup}</td>
                            <td className="border border-slate-200 px-3 py-2 font-semibold">{s.name}</td>
                            <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-bold">{s.start}</td>
                            <td className="border border-slate-200 px-3 py-2 text-center font-mono-data font-bold">{s.end}</td>
                            <td className="border border-slate-200 px-3 py-2 text-[11px] font-medium text-blue-950">
                              {!shiftWeekSch
                                ? 'Belum tersimpan'
                                : deptCount === 0 && techCount === 0
                                ? 'Tidak dipakai'
                                : `${deptCount} bagian · ${techCount} teknisi`}
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openShiftModal(s)}
                                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold mr-1"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onSaveState({
                                    ...state,
                                    shifts: state.shifts.filter((x) => x.id !== s.id),
                                  })
                                }
                                className="rounded p-1 text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* 5. SKILLS TAB */}
      {subTab === 'skills' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">Master Kategori &amp; Keterampilan Teknisi</h2>
            <div className="flex gap-2">
              <input
                type="text"
                value={newSkillCat}
                onChange={(e) => setNewSkillCat(e.target.value)}
                placeholder="Nama kategori baru..."
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  const cl = newSkillCat.trim();
                  if (!cl || state.skillCategories[cl]) return;
                  onSaveState({ ...state, skillCategories: { ...state.skillCategories, [cl]: [] } });
                  setNewSkillCat('');
                }}
                className="rounded-lg bg-blue-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-900"
              >
                + Tambah Kategori
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {skillCategories.map((cat) => (
              <div key={cat} className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="font-bold text-sm text-blue-950">{cat}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...state.skillCategories };
                      delete next[cat];
                      onSaveState({ ...state, skillCategories: next });
                    }}
                    className="text-xs font-semibold text-red-600 hover:text-red-800"
                  >
                    Hapus
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(state.skillCategories[cat] || []).map((sk) => (
                    <span
                      key={sk}
                      className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                    >
                      {sk}
                      <button
                        type="button"
                        onClick={() =>
                          onSaveState({
                            ...state,
                            skillCategories: {
                              ...state.skillCategories,
                              [cat]: state.skillCategories[cat].filter((x) => x !== sk),
                            },
                          })
                        }
                        className="text-red-600 font-bold ml-1"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <input
                  type="text"
                  placeholder="Tambah skill lalu Enter..."
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const v = (e.target as HTMLInputElement).value.trim();
                      if (!v) return;
                      if (!state.skillCategories[cat].includes(v)) {
                        onSaveState({
                          ...state,
                          skillCategories: {
                            ...state.skillCategories,
                            [cat]: [...state.skillCategories[cat], v],
                          },
                        });
                      }
                      (e.target as HTMLInputElement).value = '';
                    }
                  }}
                  className="mt-auto rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MODAL: TECH */}
      <Modal
        open={techModalOpen}
        onClose={() => setTechModalOpen(false)}
        title={editTech ? 'Edit Teknisi' : 'Tambah Teknisi'}
        size="xl"
        footer={
          <>
            <button type="button" onClick={() => setTechModalOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold">
              Batal
            </button>
            <button type="button" onClick={handleSaveTech} className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white">
              Simpan
            </button>
          </>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">ID</label>
              <input type="text" value={tEmpId} onChange={(e) => setTEmpId(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-data" />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-600 mb-1">Nama</label>
              <input type="text" value={tName} onChange={(e) => setTName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Peran</label>
              <select value={tRole} onChange={(e) => setTRole(e.target.value as TechRole)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
                <option value="technician">Teknisi</option>
                <option value="leader">Leader (Atur Tim)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Level</label>
              <input type="text" value={tLevel} onChange={(e) => setTLevel(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Gedung Utama</label>
              <select value={tHomeBldg} onChange={(e) => setTHomeBldg(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
                <option value="ALL">Semua Gedung</option>
                {buildings.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Mode Penempatan</label>
              <select value={tMode} onChange={(e) => setTMode(e.target.value as PlacementMode)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
                <option value="regular">Reguler (Rotasi per Bagian)</option>
                <option value="flexible">Flexible (Standby / Leader / Konfirmasi)</option>
                <option value="fixed">Fix (Tetap Non-Rotasi)</option>
              </select>
            </div>
            <div className="flex items-end">
              <label className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-1.5 cursor-pointer">
                <input type="checkbox" checked={tActive} onChange={(e) => setTActive(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
                <span className="font-semibold">Status Aktif Dijadwalkan</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              {tMode === 'regular' && (
                <div>
                  <label className="block font-semibold text-slate-600 mb-1.5">Penempatan Bagian &amp; Prioritas</label>
                  <div className="grid grid-cols-1 gap-2 max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3">
                    {getBuildingGroups(state, false).map((g) => {
                      const isHome = tHomeBldg === 'ALL' || g.building === tHomeBldg;
                      return (
                        <div key={g.building} className="rounded border border-slate-200 bg-white p-2.5">
                          <div className="font-bold text-blue-950 mb-1.5">
                            {g.building} ({isHome ? 'Utama' : 'Lintas Gedung'})
                          </div>
                          {g.depts.map((d) => {
                            const found = tPlacements.find((p) => p.deptId === d.id);
                            return (
                              <div key={d.id} className="flex items-center justify-between py-1">
                                <label className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(found)}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setTPlacements([
                                          ...tPlacements,
                                          { deptId: d.id, priority: isHome ? 1 : 3, order: tPlacements.length + 1 },
                                        ]);
                                      } else {
                                        setTPlacements(tPlacements.filter((x) => x.deptId !== d.id));
                                      }
                                    }}
                                  />
                                  <span>{d.name}</span>
                                </label>
                                {found && isHome && (
                                  <select
                                    value={found.priority}
                                    onChange={(e) =>
                                      setTPlacements(
                                        tPlacements.map((x) =>
                                          x.deptId === d.id
                                            ? { ...x, priority: parseInt(e.target.value, 10) as 1 | 2 | 3 }
                                            : x
                                        )
                                      )
                                    }
                                    className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px]"
                                  >
                                    <option value={1}>P1</option>
                                    <option value={2}>P2</option>
                                    <option value={3}>P3</option>
                                  </select>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {tMode === 'flexible' && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-blue-950">
                  <strong>Mode Flexible / Leader:</strong> Tidak dikunci pada rotasi satu gedung saja. Direkomendasikan otomatis saat terjadi kekosongan atau kebutuhan pengganti lintas gedung.
                </div>
              )}

              {tMode === 'fixed' && (
                <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 space-y-2">
                  <div>
                    <label className="block font-semibold mb-1">Bagian Fix</label>
                    <select value={tFixedDept} onChange={(e) => setTFixedDept(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5">
                      {getDepartmentsGroupedOrder(state, false).map((d) => (
                        <option key={d.id} value={d.id}>{d.building} — {d.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Shift Fix</label>
                    <select value={tFixedShift} onChange={(e) => setTFixedShift(e.target.value)} className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5">
                      <option value="">Ikuti Jam Kerja Bagian (Otomatis)</option>
                      {state.shifts.map((s) => (
                        <option key={s.id} value={s.id}>{formatCompactShiftLabel(s)}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-600 mb-1">Spesialisasi &amp; Keterampilan</label>
              <select value={tSpec} onChange={(e) => setTSpec(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 mb-2">
                {skillCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 mb-2">
                {[...new Set([...(state.skillCategories[tSpec] || []), ...tSkills])].map((sk) => {
                  const sel = tSkills.includes(sk);
                  return (
                    <button
                      key={sk}
                      type="button"
                      onClick={() =>
                        setTSkills(sel ? tSkills.filter((x) => x !== sk) : [...tSkills, sk])
                      }
                      className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                        sel ? 'border-blue-700 bg-blue-800 text-white' : 'border-slate-300 bg-white text-slate-700'
                      }`}
                    >
                      {sel ? '✓ ' : '+ '}
                      {sk}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customSkillInput}
                  onChange={(e) => setCustomSkillInput(e.target.value)}
                  placeholder="Tambah skill baru..."
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <button
                  type="button"
                  onClick={() => {
                    const v = customSkillInput.trim();
                    if (!v) return;
                    if (!tSkills.includes(v)) setTSkills([...tSkills, v]);
                    setCustomSkillInput('');
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold"
                >
                  +
                </button>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* MODAL: DEPT */}
      <Modal
        open={deptModalOpen}
        onClose={() => setDeptModalOpen(false)}
        title={editDept ? 'Edit Bagian Produksi' : 'Tambah Bagian Produksi'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setDeptModalOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold">Batal</button>
            <button type="button" onClick={handleSaveDept} className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white">Simpan</button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Lokasi Gedung</label>
            <input type="text" value={dBldg} onChange={(e) => setDBldg(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Nama Bagian</label>
            <input type="text" value={dName} onChange={(e) => setDName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Keterangan</label>
            <input type="text" value={dDesc} onChange={(e) => setDDesc(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Tingkat Prioritas</label>
            <select value={dTier} onChange={(e) => setDTier(e.target.value as PriorityTier)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5">
              <option value="critical">Prioritas Kritis (Wajib Selalu Terisi)</option>
              <option value="priority">Prioritas Tinggi</option>
              <option value="normal">Reguler</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={dActive} onChange={(e) => setDActive(e.target.checked)} />
              <span>Aktif</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={dFixed} onChange={(e) => setDFixed(e.target.checked)} />
              <span>Fix Non-Rotasi</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={dIndependent} onChange={(e) => setDIndependent(e.target.checked)} />
              <span>Independen Teknisi (Tidak Merangkap)</span>
            </label>
          </div>
          {dIndependent && (
            <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-blue-900">
              Teknisi yang bertugas di bagian ini difokuskan hanya pada bagian ini (tidak boleh merangkap bagian lain pada shift yang sama maupun lintas gedung, kecuali kondisi darurat kekurangan teknisi).
            </p>
          )}
        </div>
      </Modal>

      {/* MODAL: SHIFT */}
      <Modal
        open={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        title={editShift ? 'Edit Jam Kerja' : 'Tambah Jam Kerja'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setShiftModalOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold">Batal</button>
            <button type="button" onClick={handleSaveShift} className="rounded-lg bg-blue-800 px-4 py-2 text-xs font-semibold text-white">Simpan</button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Kode</label>
            <input type="text" value={sCode} onChange={(e) => setSCode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-data" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Grup Shift</label>
            <input type="text" value={sGroup} onChange={(e) => setSGroup(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div className="col-span-2">
            <label className="block font-semibold text-slate-600 mb-1">Nama Jam Kerja</label>
            <input type="text" value={sName} onChange={(e) => setSName(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Mulai</label>
            <input type="time" value={sStart} onChange={(e) => setSStart(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Selesai</label>
            <input type="time" value={sEnd} onChange={(e) => setSEnd(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5" />
          </div>
          <div className="col-span-2">
            <label className="block font-semibold text-slate-600 mb-1">Warna Label</label>
            <input type="color" value={sColor} onChange={(e) => setSColor(e.target.value)} className="h-9 w-full rounded-lg border border-slate-300 p-1" />
          </div>
        </div>
      </Modal>
    </div>
  );
};
