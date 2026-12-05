import { useMemo, useState, type FormEvent } from 'react';
import {
  Plus,
  FileText,
  ChevronRight,
  Users,
  Trash2,
  Pencil,
  UserPlus,
  Check,
  X,
  ArrowLeft,
  Search,
} from 'lucide-react';
import type { ClassGroup, ClassStudent, TestSummary } from '../types.ts';
import { formatUzDate, isMilliy45Test } from '../utils.ts';

export type HomeTab = 'tests' | 'classes';
type SortKey = 'date' | 'name' | 'papers';

interface HomeViewProps {
  activeTab: HomeTab;
  onTabChange: (tab: HomeTab) => void;
  tests: TestSummary[];
  classes: ClassGroup[];
  loading: boolean;
  error: string | null;
  onSelectTest: (testId: string) => void;
  onNewTest: (preselectedClassId?: string | null) => void;
  onCreateClass: (name: string) => Promise<ClassGroup>;
  onUpdateClass: (
    classId: string,
    payload: { name?: string; students?: ClassStudent[] }
  ) => Promise<ClassGroup | null>;
  onDeleteClass: (classId: string) => Promise<void>;
  onRetry: () => void;
}

export function HomeView({
  activeTab,
  onTabChange,
  tests,
  classes,
  loading,
  error,
  onSelectTest,
  onNewTest,
  onCreateClass,
  onUpdateClass,
  onDeleteClass,
  onRetry,
}: HomeViewProps) {
  const [classFilter, setClassFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortKey>('date');
  const [searchQuery, setSearchQuery] = useState('');

  // Class tab states
  const [newClassName, setNewClassName] = useState('');
  const [creatingClass, setCreatingClass] = useState(false);
  const [classError, setClassError] = useState<string | null>(null);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);

  // Selected class editing states
  const [editingClassName, setEditingClassName] = useState(false);
  const [editClassNameVal, setEditClassNameVal] = useState('');
  const [confirmDeleteClassId, setConfirmDeleteClassId] = useState<string | null>(null);

  // Add student to class states
  const [studentLastName, setStudentLastName] = useState('');
  const [studentFirstName, setStudentFirstName] = useState('');
  const [studentCodeId, setStudentCodeId] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);

  const selectedClass = classes.find((c) => c.id === selectedClassId) ?? null;

  const filteredAndSortedTests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = tests.filter((t) => {
      if (classFilter === 'unassigned' && t.class_id) return false;
      if (classFilter !== 'all' && classFilter !== 'unassigned' && t.class_id !== classFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${t.title} ${t.class_name ?? ''}`.toLowerCase();
      return hay.includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'name') {
        return a.title.localeCompare(b.title, 'uz');
      }
      if (sortBy === 'papers') {
        if (b.student_count !== a.student_count) return b.student_count - a.student_count;
      }
      return b.created_date.localeCompare(a.created_date);
    });
  }, [tests, classFilter, searchQuery, sortBy]);

  const handleCreateClassSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newClassName.trim();
    if (!trimmed) {
      setClassError('Sinf nomini kiriting (masalan: 10-A).');
      return;
    }
    setCreatingClass(true);
    setClassError(null);
    try {
      const created = await onCreateClass(trimmed);
      setNewClassName('');
      setSelectedClassId(created.id);
    } catch (err) {
      setClassError(err instanceof Error ? err.message : 'Sinf yaratishda xatolik.');
    } finally {
      setCreatingClass(false);
    }
  };

  const handleSaveClassRename = async () => {
    if (!selectedClass) return;
    const trimmed = editClassNameVal.trim();
    if (!trimmed) return;
    await onUpdateClass(selectedClass.id, { name: trimmed });
    setEditingClassName(false);
  };

  const handleAddStudent = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedClass) return;
    const last = studentLastName.trim();
    const first = studentFirstName.trim();
    const sid = studentCodeId.trim();
    if (!last && !first) return;

    setSavingStudent(true);
    try {
      const nextStudents: ClassStudent[] = [
        ...selectedClass.students,
        {
          id: crypto.randomUUID(),
          student_id: sid,
          last_name: last,
          first_name: first,
        },
      ];
      await onUpdateClass(selectedClass.id, { students: nextStudents });
      setStudentLastName('');
      setStudentFirstName('');
      setStudentCodeId('');
    } finally {
      setSavingStudent(false);
    }
  };

  const handleRemoveStudent = async (studentUid: string) => {
    if (!selectedClass) return;
    const nextStudents = selectedClass.students.filter((s) => s.id !== studentUid);
    await onUpdateClass(selectedClass.id, { students: nextStudents });
  };

  const handleConfirmDeleteClass = async (classId: string) => {
    await onDeleteClass(classId);
    setConfirmDeleteClassId(null);
    if (selectedClassId === classId) {
      setSelectedClassId(null);
    }
    if (classFilter === classId) {
      setClassFilter('all');
    }
  };

  return (
    <div className="space-y-4">
      {/* Error State */}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-rose-800">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[40px] px-4 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
          >
            Qayta urinish
          </button>
        </div>
      )}

      {/* TESTS TAB — Clean ZipGrade-style Sort + Search + Hairline List + Floating Action Button */}
      {activeTab === 'tests' && (
        <>
          {/* Compact Sort & Search Strip */}
          <div className="flex items-stretch gap-2">
            <div className="relative w-32 sm:w-40 shrink-0">
              <label
                htmlFor="zip-sort-select"
                className="absolute -top-2 left-2.5 bg-white px-1 text-[10px] font-semibold text-slate-500 leading-none"
              >
                Saralash
              </label>
              <select
                id="zip-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="w-full h-11 px-3 rounded-md border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:border-[#0F294A]"
              >
                <option value="date">Sana</option>
                <option value="name">Nom</option>
                <option value="papers">Varaqlar</option>
              </select>
            </div>

            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Test nomi yoki sinf bo‘yicha qidirish..."
                aria-label="Testlarni qidirish"
                className="w-full h-11 pl-9 pr-8 rounded-md border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0F294A]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Qidiruvni tozalash"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Class Filter Strip */}
          {!loading && classes.length > 0 && tests.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setClassFilter('all')}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  classFilter === 'all'
                    ? 'bg-[#0F294A] text-white'
                    : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                Barcha sinflar
              </button>
              {classes.map((cls) => (
                <button
                  key={cls.id}
                  type="button"
                  onClick={() => setClassFilter(cls.id)}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    classFilter === cls.id
                      ? 'bg-[#0F294A] text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cls.name}
                </button>
              ))}
              {tests.some((t) => !t.class_id) && (
                <button
                  type="button"
                  onClick={() => setClassFilter('unassigned')}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    classFilter === 'unassigned'
                      ? 'bg-[#0F294A] text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sinfsiz
                </button>
              )}
            </div>
          )}

          {/* Loading Skeleton */}
          {loading && (
            <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="px-4 py-3.5 animate-pulse flex items-center justify-between gap-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="h-4 w-1/2 bg-slate-200 rounded" />
                    <div className="h-3 w-1/3 bg-slate-100 rounded" />
                  </div>
                  <div className="space-y-1 text-right">
                    <div className="h-3 w-16 bg-slate-200 rounded ml-auto" />
                    <div className="h-3 w-20 bg-slate-100 rounded ml-auto" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Empty State */}
          {!loading && !error && tests.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-8 sm:p-12 text-center max-w-xl mx-auto my-4">
              <div className="w-12 h-12 rounded-xl bg-[#0F294A]/10 text-[#0F294A] flex items-center justify-center mx-auto mb-4">
                <FileText className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 font-display">
                Hali birorta test yaratilmagan
              </h2>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                Pastdagi <span className="font-semibold text-slate-900">+ Yangi test</span> tugmasini bosib test va ixtiyoriy savol ballarini kiriting — darhol titul varaqasi tayyorlanadi.
              </p>
              <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onNewTest(null)}
                  className="w-full sm:w-auto min-h-[46px] px-6 py-2.5 rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Birinchi testni yaratish</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('classes')}
                  className="w-full sm:w-auto min-h-[46px] px-5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Users className="w-4 h-4" />
                  <span>Sinf yaratish</span>
                </button>
              </div>
            </div>
          )}

          {/* Filtered Empty State */}
          {!loading && !error && tests.length > 0 && filteredAndSortedTests.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm text-slate-600">
                Qidiruv yoki tanlangan sinf bo‘yicha test topilmadi.
              </p>
              {classFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() =>
                    onNewTest(
                      classFilter !== 'unassigned' ? classFilter : null
                    )
                  }
                  className="mt-4 min-h-[42px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs font-semibold hover:bg-[#173B6B] inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Shu sinfga test yaratish</span>
                </button>
              )}
            </div>
          )}

          {/* Hairline-Divided ZipGrade Test Rows */}
          {!loading && filteredAndSortedTests.length > 0 && (
            <div className="border-y sm:border sm:rounded-lg border-slate-200 bg-white divide-y divide-slate-200 overflow-hidden -mx-3 sm:mx-0">
              {filteredAndSortedTests.map((test) => {
                const isMilliy = isMilliy45Test(
                  test.number_of_questions,
                  test.test_format ?? test.answer_key.length
                );
                const shortDate = (test.created_date || '').slice(0, 10);
                return (
                  <button
                    key={test.id}
                    type="button"
                    onClick={() => onSelectTest(test.id)}
                    className="w-full text-left px-4 py-3 hover:bg-[#0F294A]/[0.03] active:bg-[#0F294A]/[0.06] transition-colors flex items-center justify-between gap-4 min-h-[58px] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0F294A]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium text-slate-900 truncate">
                        {test.title}
                      </p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {test.class_name ? `${test.class_name} · ` : ''}
                        <span className="font-mono tabular-nums">
                          {isMilliy ? '45 savol (Milliy)' : `${test.number_of_questions} savol`}
                        </span>
                        {test.average_score_percent !== null && (
                          <span className="font-mono tabular-nums">
                            {' '}
                            · O‘rtacha: {test.average_score_percent}%
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="text-right shrink-0 font-mono tabular-nums leading-tight">
                      <p className="text-xs font-medium text-slate-700">
                        Varaqlar: {test.student_count}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">{shortDate}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Floating + Yangi test Button (ZipGrade Style) */}
          <button
            type="button"
            onClick={() =>
              onNewTest(
                selectedClass?.id ??
                  (classFilter !== 'all' && classFilter !== 'unassigned' ? classFilter : null)
              )
            }
            className="fixed bottom-18 right-4 sm:bottom-20 sm:right-8 z-20 min-h-[46px] px-4 py-2.5 rounded-lg bg-[#0F294A] hover:bg-[#173B6B] active:scale-[0.98] text-white text-xs sm:text-sm font-semibold uppercase tracking-wide shadow-lg inline-flex items-center gap-2 transition-all whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Yangi test</span>
          </button>
        </>
      )}

      {/* CLASSES TAB */}
      {activeTab === 'classes' && !selectedClass && (
        <div className="space-y-5">
          {/* Create New Class Form */}
          <form
            onSubmit={handleCreateClassSubmit}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
          >
            <h2 className="text-base font-semibold text-slate-900">Yangi sinf yaratish</h2>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={newClassName}
                onChange={(e) => {
                  setNewClassName(e.target.value);
                  setClassError(null);
                }}
                placeholder="Sinf nomi (masalan: 10-A, 11-B, Fizika guruhi)"
                className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-[#0F294A]"
              />
              <button
                type="submit"
                disabled={creatingClass}
                className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#0F294A] text-white text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{creatingClass ? 'Yaratilmoqda...' : 'Sinf yaratish'}</span>
              </button>
            </div>
            {classError && <p className="text-xs text-rose-600 font-medium">{classError}</p>}
          </form>

          {/* Classes List */}
          {classes.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <Users className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <p className="text-sm font-semibold text-slate-900">Hali birorta sinf yaratilmagan</p>
              <p className="text-xs text-slate-500 mt-1">
                Yuqoridan sinf nomini yozib yarating, so‘ng unga o‘quvchilar va testlarni biriktiring.
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-200 overflow-hidden">
              {classes.map((cls) => {
                const classTestsCount = tests.filter((t) => t.class_id === cls.id).length;
                return (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => {
                      setSelectedClassId(cls.id);
                      setEditingClassName(false);
                      setEditClassNameVal(cls.name);
                      setConfirmDeleteClassId(null);
                    }}
                    className="w-full text-left px-4 py-3.5 hover:bg-[#0F294A]/[0.03] transition-colors flex items-center justify-between gap-3"
                  >
                    <div>
                      <h3 className="text-sm sm:text-base font-medium text-slate-900">
                        {cls.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                        {cls.students.length} ta o‘quvchi · {classTestsCount} ta test ·{' '}
                        {formatUzDate(cls.created_at)}
                      </p>
                    </div>
                    <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SELECTED CLASS DETAIL PANEL */}
      {activeTab === 'classes' && selectedClass && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setSelectedClassId(null)}
              className="min-h-[42px] px-3 -ml-3 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center gap-2 text-sm font-medium transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Barcha sinflar</span>
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNewTest(selectedClass.id)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs sm:text-sm font-semibold hover:bg-[#173B6B] inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>Shu sinfga test yaratish</span>
              </button>

              {confirmDeleteClassId === selectedClass.id ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleConfirmDeleteClass(selectedClass.id)}
                    className="min-h-[42px] px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                  >
                    Ha, o‘chirish
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteClassId(null)}
                    className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600"
                  >
                    Yo‘q
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteClassId(selectedClass.id)}
                  className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1.5 text-xs font-semibold"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>O‘chirish</span>
                </button>
              )}
            </div>
          </div>

          {/* Class Title & Rename Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-3">
            {editingClassName ? (
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <input
                  type="text"
                  value={editClassNameVal}
                  onChange={(e) => setEditClassNameVal(e.target.value)}
                  className="min-h-[42px] px-3.5 py-1.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:border-[#0F294A]"
                />
                <button
                  type="button"
                  onClick={handleSaveClassRename}
                  className="min-h-[42px] px-4 py-1.5 rounded-xl bg-[#0F294A] text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Check className="w-4 h-4" />
                  <span>Saqlash</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingClassName(false)}
                  className="min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 text-xs font-medium inline-flex items-center gap-1"
                >
                  <X className="w-4 h-4" />
                  <span>Bekor</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900 font-display">
                    {selectedClass.name}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {selectedClass.students.length} ta o‘quvchi ·{' '}
                    {tests.filter((t) => t.class_id === selectedClass.id).length} ta test
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditClassNameVal(selectedClass.name);
                    setEditingClassName(true);
                  }}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 inline-flex items-center gap-1 text-xs font-medium"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Nomini o‘zgartirish</span>
                </button>
              </div>
            )}
          </div>

          {/* Add Student Form */}
          <form
            onSubmit={handleAddStudent}
            className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#0F294A]" />
              <span>Sinfga o‘quvchi qo‘shish</span>
            </h3>
            <p className="text-xs text-slate-500">
              O‘quvchiga 5 xonali ID raqam biriktirsangiz, varaq skanerlanganda Familiya va Ism oflayn rejimda ham avtomatik chiqadi.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={studentLastName}
                onChange={(e) => setStudentLastName(e.target.value)}
                placeholder="Familiya"
                className="sm:col-span-4 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#0F294A]"
              />
              <input
                type="text"
                value={studentFirstName}
                onChange={(e) => setStudentFirstName(e.target.value)}
                placeholder="Ism"
                className="sm:col-span-4 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#0F294A]"
              />
              <input
                type="text"
                value={studentCodeId}
                onChange={(e) => setStudentCodeId(e.target.value)}
                placeholder="ID (masalan: 10001)"
                className="sm:col-span-2 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:border-[#0F294A]"
              />
              <button
                type="submit"
                disabled={savingStudent || (!studentLastName.trim() && !studentFirstName.trim())}
                className="sm:col-span-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#0F294A] text-white text-xs sm:text-sm font-semibold hover:bg-[#173B6B] disabled:opacity-50"
              >
                {savingStudent ? '...' : 'Qo‘shish'}
              </button>
            </div>
          </form>

          {/* Students Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                O‘quvchilar ro‘yxati ({selectedClass.students.length})
              </h3>
            </div>
            {selectedClass.students.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Hali bu sinfda o‘quvchilar yo‘q. Yuqoridagi formadan qo‘shishingiz mumkin.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {selectedClass.students.map((st, idx) => (
                  <div
                    key={st.id}
                    className="px-5 py-3 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-xs font-mono tabular-nums text-slate-400 w-6">
                        {idx + 1}.
                      </span>
                      <span className="font-medium text-slate-900 truncate">
                        {[st.last_name, st.first_name].filter(Boolean).join(' ')}
                      </span>
                      {st.student_id && (
                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          ID: {st.student_id}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveStudent(st.id)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      aria-label="O‘quvchini o‘chirish"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
