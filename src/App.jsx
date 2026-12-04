import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Clock,
  Users,
  CheckCircle2,
  Search,
  Plus,
  Upload,
  Download,
  Lock,
  Wifi,
  WifiOff,
  Volume2,
  VolumeX,
  Trash2,
  RotateCcw,
  FileSpreadsheet,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import PinLock from './components/PinLock';
import { GROUPS, generateSampleStudents } from './data/sampleStudents';
import {
  isFirebaseConfigured,
  subscribeState,
  saveState,
  createInitialState,
} from './lib/storage';

function formatClock(ts) {
  return new Date(ts).toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatRemaining(ms) {
  const totalSec = Math.floor(Math.abs(ms) / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const prefix = ms < 0 ? '+' : '';
  return `${prefix}${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function playSoftChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18); // A5
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.6);
  } catch {
    // Ignore audio restrictions if user hasn't interacted yet
  }
}

export default function App() {
  const [unlocked, setUnlocked] = useState(
    () => sessionStorage.getItem('leaders_art_unlocked') === '1'
  );
  const [appState, setAppState] = useState(() => createInitialState());
  const [now, setNow] = useState(() => Date.now());
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('전체');
  const [rightTab, setRightTab] = useState('active'); // 'active' | 'history' | 'students'
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [syncMode, setSyncMode] = useState(
    isFirebaseConfigured ? 'firebase' : 'local'
  );
  const [syncError, setSyncError] = useState('');

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newGroup, setNewGroup] = useState('초등저');
  const [newDuration, setNewDuration] = useState(50);

  const [showCsvModal, setShowCsvModal] = useState(false);
  const [csvText, setCsvText] = useState('');

  const alertedIdsRef = useRef(new Set());

  useEffect(() => {
    const unsub = subscribeState(
      (data) => {
        setAppState({
          students: data.students || [],
          activeSessions: data.activeSessions || [],
          history: data.history || [],
        });
        setSyncError('');
      },
      (err) => {
        setSyncError(err?.message || '동기화 오류');
      },
      (mode) => setSyncMode(mode)
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const persist = async (updater) => {
    setAppState((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      saveState(next).catch((err) => setSyncError(err?.message || '저장 실패'));
      return next;
    });
  };

  const activeIds = useMemo(
    () => new Set(appState.activeSessions.map((s) => s.studentId)),
    [appState.activeSessions]
  );

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return appState.students.filter((s) => {
      if (groupFilter !== '전체' && s.group !== groupFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.group.toLowerCase().includes(q)
      );
    });
  }, [appState.students, groupFilter, search]);

  const enrichedTimers = useMemo(() => {
    return appState.activeSessions
      .map((s) => {
        const student = appState.students.find((st) => st.id === s.studentId) || {
          id: s.studentId,
          name: s.studentId,
          group: '',
        };
        const totalMs = (s.durationMin || 50) * 60 * 1000;
        const elapsedMs = now - s.startTime;
        const remainingMs = totalMs - elapsedMs;
        const progress = Math.min(100, Math.max(0, (elapsedMs / totalMs) * 100));
        return { ...s, student, remainingMs, progress };
      })
      .sort((a, b) => a.remainingMs - b.remainingMs);
  }, [appState.activeSessions, appState.students, now]);

  // Trigger soft chime once when a student reaches 00:00
  useEffect(() => {
    if (!soundEnabled) return;
    enrichedTimers.forEach((item) => {
      if (item.remainingMs <= 0 && !alertedIdsRef.current.has(item.studentId)) {
        alertedIdsRef.current.add(item.studentId);
        playSoftChime();
      }
    });
  }, [enrichedTimers, soundEnabled]);

  const warningCount = enrichedTimers.filter(
    (t) => t.remainingMs > 0 && t.remainingMs <= 10 * 60 * 1000
  ).length;
  const doneCount = enrichedTimers.filter((t) => t.remainingMs <= 0).length;

  const handleCheckIn = (student) => {
    if (activeIds.has(student.id)) return;
    alertedIdsRef.current.delete(student.id);
    persist((prev) => ({
      ...prev,
      activeSessions: [
        ...prev.activeSessions,
        {
          studentId: student.id,
          startTime: Date.now(),
          durationMin: student.defaultMinutes || 50,
          note: '',
        },
      ],
    }));
  };

  const handleAdjustTime = (studentId, deltaMin) => {
    persist((prev) => ({
      ...prev,
      activeSessions: prev.activeSessions.map((s) =>
        s.studentId === studentId
          ? { ...s, durationMin: Math.max(10, (s.durationMin || 50) + deltaMin) }
          : s
      ),
    }));
  };

  const handleUpdateNote = (studentId, note) => {
    persist((prev) => ({
      ...prev,
      activeSessions: prev.activeSessions.map((s) =>
        s.studentId === studentId ? { ...s, note } : s
      ),
    }));
  };

  const handleCheckOut = (studentId) => {
    alertedIdsRef.current.delete(studentId);
    persist((prev) => {
      const session = prev.activeSessions.find((s) => s.studentId === studentId);
      if (!session) return prev;
      const student = prev.students.find((st) => st.id === studentId);
      const endTime = Date.now();
      const stayedMin = Math.max(1, Math.round((endTime - session.startTime) / 60000));
      return {
        ...prev,
        activeSessions: prev.activeSessions.filter((s) => s.studentId !== studentId),
        history: [
          {
            studentId: session.studentId,
            name: student ? student.name : session.studentId,
            group: student ? student.group : '',
            startTime: session.startTime,
            endTime,
            stayedMin,
            note: session.note || '',
          },
          ...prev.history,
        ],
      };
    });
  };

  const getNextStudentNumber = (students) => {
    let maxNum = 0;
    for (const s of students) {
      const m = /^S-(\d+)$/.exec(s.id || '');
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
    return Math.max(maxNum, students.length);
  };

  const handleAddStudent = (e) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;

    const dupExists = appState.students.some(
      (s) => s.name.trim().toLowerCase() === trimmed.toLowerCase() && s.group === newGroup
    );
    if (dupExists) {
      const ok = window.confirm(
        `[${newGroup}] 반에 '${trimmed}' 학생이 이미 등록되어 있습니다.\n동명이인으로 추가할까요?`
      );
      if (!ok) return;
    }

    persist((prev) => {
      const nextNum = getNextStudentNumber(prev.students) + 1;
      const id = 'S-' + String(nextNum).padStart(3, '0');
      return {
        ...prev,
        students: [
          { id, name: trimmed, group: newGroup, defaultMinutes: Number(newDuration) || 50 },
          ...prev.students,
        ],
      };
    });
    setNewName('');
    setShowAddModal(false);
  };

  const importRows = (rows) => {
    const headerKeywords = new Set(['이름', '학생명', '성명', 'name', '학생이름']);
    const cleaned = rows
      .map((r) => [
        String(r[0] ?? '').trim(),
        String(r[1] ?? '').trim(),
        String(r[2] ?? '').trim(),
      ])
      .filter(([name]) => name && !headerKeywords.has(name.toLowerCase()));

    if (!cleaned.length) {
      window.alert('등록할 학생 정보가 없습니다. (이름 열을 확인해 주세요)');
      return;
    }

    const existingKeys = new Set(
      appState.students.map((s) => `${s.name.trim().toLowerCase()}|${s.group}`)
    );

    let counter = getNextStudentNumber(appState.students);
    const imported = [];
    let skippedDupCount = 0;

    for (const [rawName, rawGroup, rawMin] of cleaned) {
      const group = GROUPS.includes(rawGroup) ? rawGroup : rawGroup || '초등저';
      const key = `${rawName.toLowerCase()}|${group}`;

      if (existingKeys.has(key)) {
        skippedDupCount += 1;
        continue;
      }
      existingKeys.add(key);
      counter += 1;
      imported.push({
        id: 'S-' + String(counter).padStart(3, '0'),
        name: rawName,
        group,
        defaultMinutes: parseInt(rawMin, 10) || 50,
      });
    }

    if (imported.length > 0) {
      persist((prev) => ({
        ...prev,
        students: [...imported, ...prev.students],
      }));
    }

    setCsvText('');
    setShowCsvModal(false);

    if (skippedDupCount > 0 && imported.length === 0) {
      window.alert(`모두 이미 등록된 학생입니다. (중복 ${skippedDupCount}명 제외)`);
    } else if (skippedDupCount > 0) {
      window.alert(
        `총 ${cleaned.length}명 중 ${imported.length}명 추가 완료!\n(중복 ${skippedDupCount}명은 자동으로 제외되었습니다)`
      );
    } else {
      window.alert(`${imported.length}명 일괄 등록 완료!`);
    }
  };

  const handleBulkCsvImport = () => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) return;
    const rows = lines.map((line) => line.split(/[,\t]/));
    importRows(rows);
  };

  const handleDownloadExcelTemplate = () => {
    const templateData = [
      ['이름', '반', '수업시간'],
      ['김서연', '초등저', 50],
      ['박도윤', '유치부', 50],
      ['이하준', '초등고', 60],
    ];
    const ws = XLSX.utils.aoa_to_sheet(templateData);
    ws['!cols'] = [{ wch: 16 }, { wch: 12 }, { wch: 12 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '학생명단');
    XLSX.writeFile(wb, '리더스아트_학생등록_양식.xlsx');
  };

  const handleExcelFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const isCsv = file.name.toLowerCase().endsWith('.csv');
      if (isCsv) {
        let text = '';
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch {
          text = new TextDecoder('euc-kr').decode(buf);
        }
        const rows = text
          .replace(/^\uFEFF/, '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => l.split(/[,\t]/));
        importRows(rows);
      } else {
        const wb = XLSX.read(buf, { type: 'array' });
        const sheetName = wb.SheetNames[0];
        const sheet = wb.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        importRows(rows);
      }
    } catch (err) {
      window.alert(`파일을 읽는 중 오류가 발생했습니다: ${err?.message || '알 수 없는 오류'}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleClearAllStudents = () => {
    if (
      !window.confirm(
        '등록된 모든 학생 명단과 현재 진행 중인 타이머를 비우시겠습니까?\n(오늘 하원 기록은 유지됩니다)'
      )
    ) {
      return;
    }
    persist((prev) => ({
      ...prev,
      students: [],
      activeSessions: [],
    }));
  };

  const handleDeleteStudent = (id) => {
    persist((prev) => ({
      ...prev,
      students: prev.students.filter((s) => s.id !== id),
      activeSessions: prev.activeSessions.filter((s) => s.studentId !== id),
    }));
  };

  const handleResetSamples = () => {
    persist((prev) => ({
      ...prev,
      students: generateSampleStudents(200),
    }));
  };

  const handleExportHistoryCsv = () => {
    const header = '고유번호,이름,반,등원시각,하원시각,수업시간(분),메모\n';
    const rows = appState.history
      .map(
        (h) =>
          `${h.studentId},${h.name},${h.group},${formatClock(h.startTime)},${formatClock(
            h.endTime
          )},${h.stayedMin},${(h.note || '').replace(/,/g, ' ')}`
      )
      .join('\n');
    const blob = new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `리더스아트_출석기록_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!unlocked) {
    return <PinLock onUnlock={() => setUnlocked(true)} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="max-w-7xl mx-auto p-4 md:p-6 space-y-5">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl md:text-2xl font-bold tracking-tight text-slate-900">
                🎨 리더스아트 50분 출석부
              </h1>
              {syncMode === 'wifi-server' ? (
                <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                  <Wifi className="w-3.5 h-3.5" /> 학원 와이파이 서버 연결됨
                </span>
              ) : syncMode === 'firebase' ? (
                <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                  <Wifi className="w-3.5 h-3.5" /> 실시간 클라우드 동기화 중
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-medium">
                  <WifiOff className="w-3.5 h-3.5" /> 로컬 모드 (단독 패드)
                </span>
              )}
              {syncError && (
                <span className="text-xs text-rose-600 font-medium">{syncError}</span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              개인정보(연락처·주소) 없이 <strong className="text-slate-700">고유번호 + 표시이름 + 구분태그</strong>만 저장합니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setSoundEnabled((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 transition"
              title="종료 알림음 켜기/끄기"
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4 text-indigo-600" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-400" />
              )}
              알림음
            </button>
            <button
              onClick={() => setShowCsvModal(true)}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 transition"
            >
              <Upload className="w-4 h-4" /> 일괄 등록
            </button>
            <button
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 transition"
            >
              <Plus className="w-4 h-4" /> 학생 등록
            </button>
            <button
              onClick={() => {
                sessionStorage.removeItem('leaders_art_unlocked');
                setUnlocked(false);
              }}
              className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 transition"
            >
              <Lock className="w-4 h-4" /> 잠금
            </button>
          </div>
        </header>

        {/* Summary Cards */}
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">현재 수업 중</div>
            <div className="text-2xl font-bold mt-1 tabular-nums">{enrichedTimers.length}명</div>
          </div>
          <div className="bg-white border border-amber-200 rounded-xl p-4">
            <div className="text-xs text-amber-700 font-medium">🟡 마무리 준비 (10분↓)</div>
            <div className="text-2xl font-bold mt-1 tabular-nums text-amber-600">{warningCount}명</div>
          </div>
          <div className="bg-white border border-rose-200 rounded-xl p-4">
            <div className="text-xs text-rose-700 font-medium">🔴 하원 시간 (종료)</div>
            <div className="text-2xl font-bold mt-1 tabular-nums text-rose-600">{doneCount}명</div>
          </div>
          <div className="bg-white border border-emerald-200 rounded-xl p-4">
            <div className="text-xs text-emerald-700 font-medium">오늘 하원 완료</div>
            <div className="text-2xl font-bold mt-1 tabular-nums text-emerald-600">
              {appState.history.length}명
            </div>
          </div>
        </section>

        {/* Main 2-Column Dashboard */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left on Desktop / Second on Mobile: Quick Check-in (200 Students) */}
          <section className="order-2 lg:order-1 lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                ⚡ 빠른 등원 체크 (전체 {appState.students.length}명)
              </h2>
              <span className="text-xs text-slate-500">터치 시 50분 시작</span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="이름, 고유번호(S-001), 반 검색..."
                className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              {['전체', ...GROUPS].map((g) => (
                <button
                  key={g}
                  onClick={() => setGroupFilter(g)}
                  className={`px-3 py-1.5 rounded-full border transition ${
                    groupFilter === g
                      ? 'bg-indigo-600 text-white border-indigo-600 font-medium'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 max-h-[280px] lg:max-h-[520px] overflow-y-auto pr-1">
              {filteredStudents.length === 0 ? (
                <div className="text-xs text-slate-400 text-center py-10">
                  검색 결과가 없습니다.
                </div>
              ) : (
                filteredStudents.slice(0, 80).map((s) => {
                  const isActive = activeIds.has(s.id);
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-500">
                          {s.id}
                        </span>
                        <span className="text-sm font-semibold text-slate-800 truncate">
                          {s.name}
                        </span>
                        <span className="text-xs text-slate-500">{s.group}</span>
                      </div>
                      {isActive ? (
                        <span className="text-xs px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium whitespace-nowrap">
                          수업 중
                        </span>
                      ) : (
                        <button
                          onClick={() => handleCheckIn(s)}
                          className="text-xs px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 active:scale-95 transition whitespace-nowrap"
                        >
                          등원 ({s.defaultMinutes || 50}분)
                        </button>
                      )}
                    </div>
                  );
                })
              )}
              {filteredStudents.length > 80 && (
                <div className="text-xs text-center text-slate-400 py-2">
                  검색어로 더 좁혀보세요 (총 {filteredStudents.length}명)
                </div>
              )}
            </div>
          </section>

          {/* Right on Desktop / First on Mobile: Active Timers / History / Students */}
          <section className="order-1 lg:order-2 lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                <button
                  onClick={() => setRightTab('active')}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
                    rightTab === 'active'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" /> 수업 중 (남은 시간순)
                </button>
                <button
                  onClick={() => setRightTab('history')}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
                    rightTab === 'history'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> 오늘 하원 기록
                </button>
                <button
                  onClick={() => setRightTab('students')}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
                    rightTab === 'students'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" /> 학생 명단
                </button>
              </div>
              <span className="text-xs text-slate-500 font-mono">현재 {formatClock(now)}</span>
            </div>

            {/* Tab 1: Active Timers */}
            {rightTab === 'active' && (
              <div className="space-y-2.5 max-h-[560px] overflow-y-auto pr-1">
                {enrichedTimers.length === 0 ? (
                  <div className="text-xs text-slate-400 text-center py-16">
                    현재 수업 중인 학생이 없습니다. 왼쪽에서 학생을 등원 체크해 주세요.
                  </div>
                ) : (
                  enrichedTimers.map((item) => {
                    const isDone = item.remainingMs <= 0;
                    const isWarning = !isDone && item.remainingMs <= 10 * 60 * 1000;

                    const borderCls = isDone
                      ? 'border-rose-300 bg-rose-50/40'
                      : isWarning
                      ? 'border-amber-300 bg-amber-50/40'
                      : 'border-slate-200 bg-slate-50/60';

                    const barCls = isDone
                      ? 'bg-rose-500'
                      : isWarning
                      ? 'bg-amber-500'
                      : 'bg-indigo-600';

                    const timeCls = isDone
                      ? 'text-rose-600'
                      : isWarning
                      ? 'text-amber-600'
                      : 'text-slate-900';

                    const expectedEnd = formatClock(
                      item.startTime + (item.durationMin || 50) * 60 * 1000
                    );

                    return (
                      <div
                        key={item.studentId}
                        className={`p-4 rounded-xl border ${borderCls} space-y-2.5`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              {isDone ? (
                                <span className="text-xs px-2 py-0.5 rounded-full bg-rose-600 text-white font-semibold">
                                  🔴 하원 시간!
                                </span>
                              ) : isWarning ? (
                                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-400 text-slate-900 font-semibold">
                                  🟡 마무리 준비
                                </span>
                              ) : (
                                <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium">
                                  🔵 수업 중
                                </span>
                              )}
                              <span className="text-base font-bold text-slate-900">
                                {item.student.name}
                              </span>
                              <span className="text-xs font-mono text-slate-500">
                                {item.student.id} · {item.student.group}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500">
                              등원 {formatClock(item.startTime)} → 종료 예정 {expectedEnd} (
                              {item.durationMin || 50}분)
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className={`text-2xl font-bold font-mono tabular-nums ${timeCls}`}>
                              {formatRemaining(item.remainingMs)}
                            </div>
                            <div className="text-xs text-slate-500">
                              {isDone ? '초과 시간' : '남은 시간'}
                            </div>
                          </div>
                        </div>

                        <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className={`h-full ${barCls} transition-all duration-300`}
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => handleAdjustTime(item.studentId, -5)}
                              className="text-xs px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100"
                            >
                              -5분
                            </button>
                            <button
                              onClick={() => handleAdjustTime(item.studentId, 5)}
                              className="text-xs px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100"
                            >
                              +5분
                            </button>
                            <input
                              type="text"
                              value={item.note || ''}
                              onChange={(e) => handleUpdateNote(item.studentId, e.target.value)}
                              placeholder="메모 (예: 차량)"
                              className="text-xs px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 w-28 md:w-36 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            />
                          </div>

                          <button
                            onClick={() => handleCheckOut(item.studentId)}
                            className="text-xs px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 active:scale-95 transition"
                          >
                            ✓ 하원 완료
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Tab 2: Today's History */}
            {rightTab === 'history' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-500">
                    총 {appState.history.length}건의 하원 기록
                  </span>
                  {appState.history.length > 0 && (
                    <button
                      onClick={handleExportHistoryCsv}
                      className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                    >
                      <Download className="w-3.5 h-3.5" /> CSV 다운로드
                    </button>
                  )}
                </div>
                <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                  {appState.history.length === 0 ? (
                    <div className="text-xs text-slate-400 text-center py-16">
                      오늘 하원 완료된 기록이 아직 없습니다.
                    </div>
                  ) : (
                    appState.history.map((h, idx) => (
                      <div
                        key={`${h.studentId}-${h.endTime}-${idx}`}
                        className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-slate-500">{h.studentId}</span>
                          <span className="font-semibold text-sm text-slate-800">{h.name}</span>
                          <span className="text-slate-500">{h.group}</span>
                          {h.note && (
                            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                              {h.note}
                            </span>
                          )}
                        </div>
                        <div className="text-right text-slate-500">
                          {formatClock(h.startTime)} ~ {formatClock(h.endTime)}{' '}
                          <span className="font-semibold text-slate-800">({h.stayedMin}분)</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Tab 3: Minimal-Info Student Management */}
            {rightTab === 'students' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">
                    등록된 학생 {appState.students.length}명 (고유번호·이름·반만 저장)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={handleClearAllStudents}
                      className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> 전체 명단 비우기
                    </button>
                    <button
                      onClick={handleResetSamples}
                      className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> 200명 예시 초기화
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
                  {appState.students.slice(0, 100).map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-slate-500">{s.id}</span>
                        <span className="font-semibold text-sm text-slate-800">{s.name}</span>
                        <span className="text-slate-500">{s.group}</span>
                        <span className="text-slate-400">({s.defaultMinutes || 50}분)</span>
                      </div>
                      <button
                        onClick={() => handleDeleteStudent(s.id)}
                        className="p-1.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                        title="삭제"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Add Student Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleAddStudent}
            className="bg-white border border-slate-200 rounded-2xl p-5 w-full max-w-sm space-y-4 shadow-lg"
          >
            <h3 className="text-base font-bold text-slate-900">최소 정보 학생 등록</h3>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-600 mb-1">표시 이름 (또는 별명/이니셜)</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="예: 김민준 또는 민준(수채화)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">구분 태그</label>
                <select
                  value={newGroup}
                  onChange={(e) => setNewGroup(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                >
                  {GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">기본 수업 시간 (분)</label>
                <input
                  type="number"
                  min={10}
                  max={180}
                  value={newDuration}
                  onChange={(e) => setNewDuration(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-xs px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="submit"
                className="text-xs px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                등록하기
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Excel / CSV Bulk Import Modal */}
      {showCsvModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 w-full max-w-md space-y-4 shadow-lg">
            <h3 className="text-base font-bold text-slate-900">학생 일괄 등록 (엑셀 / 복사·붙여넣기)</h3>

            {/* Option 1: Excel / CSV File Upload */}
            <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2.5">
              <div className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                방법 1. 엑셀 파일로 한 번에 올리기 (추천)
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                양식 파일(<code>이름, 반, 수업시간</code>)을 받아 채운 뒤 올려주세요. (<code>.xlsx</code>, <code>.xls</code>, <code>.csv</code> 모두 지원)
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleDownloadExcelTemplate}
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-white border border-indigo-200 text-indigo-700 font-medium hover:bg-indigo-50 transition"
                >
                  <Download className="w-3.5 h-3.5" /> 엑셀 양식 다운로드 (.xlsx)
                </button>
                <label className="inline-flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700 transition cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> 엑셀/CSV 파일 선택
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelFileUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {/* Option 2: Copy & Paste */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700">
                방법 2. 또는 엑셀에서 복사/붙여넣기
              </div>
              <textarea
                rows={5}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={'김서연, 초등저, 50\n박도윤, 유치부, 50\n이하준, 초등고, 60'}
                className="w-full p-3 text-xs font-mono rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCsvModal(false)}
                className="text-xs px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50"
              >
                닫기
              </button>
              <button
                type="button"
                onClick={handleBulkCsvImport}
                className="text-xs px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
              >
                붙여넣기 추가
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
