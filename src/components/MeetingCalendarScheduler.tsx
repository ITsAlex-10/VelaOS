import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Calendar as CalendarIcon,
  Clock,
  AlertTriangle,
  CheckCircle2,
  X
} from 'lucide-react';
import { cn } from '../lib/utils';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { Meeting } from '../types';

export interface NormalizedAgendaItem {
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  dateKey: string;
  startTimeLabel: string;
  endTimeLabel: string;
  source: 'vela' | 'google';
  link?: string;
}

export interface MeetingCalendarSchedulerProps {
  value: string; // 'YYYY-MM-DDTHH:mm' or ''
  onChange: (nextValue: string) => void;
  label?: string;
  required?: boolean;
  excludeMeetingId?: string;
  allowClear?: boolean;
}

const WEEKDAY_LABELS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const QUICK_TIME_SLOTS = [
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00'
];

const pad2 = (n: number) => String(n).padStart(2, '0');

export const toLocalDateKey = (d: Date): string =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

export const toLocalTimeLabel = (d: Date): string =>
  `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

const parseDateKey = (key: string): Date => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

export const normalizeWorkspaceEvents = (
  meetings: Meeting[],
  primaryCalendarEvents: Meeting[]
): NormalizedAgendaItem[] => {
  const map = new Map<string, NormalizedAgendaItem>();

  const ingest = (list: Meeting[], fallbackSource: 'vela' | 'google') => {
    for (const item of list) {
      if (!item.rawDate) continue;
      const start = new Date(item.rawDate);
      if (Number.isNaN(start.getTime())) continue;
      const end = item.rawEndDate
        ? new Date(item.rawEndDate)
        : new Date(start.getTime() + 3600000);
      const validEnd = Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()
        ? new Date(start.getTime() + 3600000)
        : end;

      const source = item.calendarSource || fallbackSource;
      if (!map.has(item.id) || source === 'vela') {
        map.set(item.id, {
          id: item.id,
          title: item.clientName || 'Reunião',
          startMs: start.getTime(),
          endMs: validEnd.getTime(),
          dateKey: toLocalDateKey(start),
          startTimeLabel: toLocalTimeLabel(start),
          endTimeLabel: toLocalTimeLabel(validEnd),
          source,
          link: item.link
        });
      }
    }
  };

  ingest(primaryCalendarEvents || [], 'google');
  ingest(meetings || [], 'vela');

  return Array.from(map.values()).sort((a, b) => a.startMs - b.startMs);
};

export const MeetingCalendarScheduler: React.FC<MeetingCalendarSchedulerProps> = ({
  value,
  onChange,
  label = 'Data e Hora da Reunião',
  required = false,
  excludeMeetingId,
  allowClear = false
}) => {
  const { meetings, primaryCalendarEvents, accessToken } = useWorkspace();

  const todayKey = React.useMemo(() => toLocalDateKey(new Date()), []);
  const hasSelectedValue = Boolean(value && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value));

  const selectedDateKey = hasSelectedValue ? value.split('T')[0] : '';
  const selectedTime = hasSelectedValue ? value.split('T')[1].slice(0, 5) : '';

  const [browsingDateKey, setBrowsingDateKey] = React.useState<string>(() =>
    selectedDateKey || todayKey
  );

  const activeDateKey = selectedDateKey || browsingDateKey;

  const [viewMonth, setViewMonth] = React.useState<{ year: number; month: number }>(() => {
    const d = parseDateKey(activeDateKey);
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  // Keep viewMonth & browsingDateKey synced if parent value jumps externally
  React.useEffect(() => {
    if (!selectedDateKey) return;
    setBrowsingDateKey(selectedDateKey);
    const d = parseDateKey(selectedDateKey);
    setViewMonth({ year: d.getFullYear(), month: d.getMonth() });
  }, [selectedDateKey]);

  const allEvents = React.useMemo(
    () => normalizeWorkspaceEvents(meetings, primaryCalendarEvents),
    [meetings, primaryCalendarEvents]
  );

  const eventsByDate = React.useMemo(() => {
    const grouped = new Map<string, NormalizedAgendaItem[]>();
    for (const ev of allEvents) {
      const arr = grouped.get(ev.dateKey) || [];
      arr.push(ev);
      grouped.set(ev.dateKey, arr);
    }
    return grouped;
  }, [allEvents]);

  const calendarCells = React.useMemo(() => {
    const first = new Date(viewMonth.year, viewMonth.month, 1);
    const mondayOffset = (first.getDay() + 6) % 7;
    const gridStart = new Date(viewMonth.year, viewMonth.month, 1 - mondayOffset);

    const cells: Array<{
      dateKey: string;
      dayNumber: number;
      inCurrentMonth: boolean;
      isToday: boolean;
      events: NormalizedAgendaItem[];
    }> = [];

    for (let i = 0; i < 42; i++) {
      const cellDate = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + i
      );
      const dateKey = toLocalDateKey(cellDate);
      cells.push({
        dateKey,
        dayNumber: cellDate.getDate(),
        inCurrentMonth:
          cellDate.getMonth() === viewMonth.month &&
          cellDate.getFullYear() === viewMonth.year,
        isToday: dateKey === todayKey,
        events: eventsByDate.get(dateKey) || []
      });
    }

    return cells;
  }, [viewMonth, todayKey, eventsByDate]);

  const monthTitle = React.useMemo(() => {
    const raw = new Date(viewMonth.year, viewMonth.month, 1).toLocaleDateString('pt-PT', {
      month: 'long',
      year: 'numeric'
    });
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }, [viewMonth]);

  const activeDayTitle = React.useMemo(() => {
    const d = parseDateKey(activeDateKey);
    const raw = d.toLocaleDateString('pt-PT', {
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    });
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }, [activeDateKey]);

  const activeDayEvents = React.useMemo(
    () => eventsByDate.get(activeDateKey) || [],
    [eventsByDate, activeDateKey]
  );

  const checkSlotOverlaps = React.useCallback(
    (dateKey: string, timeStr: string) => {
      if (!dateKey || !timeStr) return [];
      const [y, m, d] = dateKey.split('-').map(Number);
      const [hh, mm] = timeStr.split(':').map(Number);
      if ([y, m, d, hh, mm].some((n) => Number.isNaN(n))) return [];

      const slotStart = new Date(y, m - 1, d, hh, mm, 0).getTime();
      const slotEnd = slotStart + 3600000;
      const dayList = eventsByDate.get(dateKey) || [];
      return dayList.filter(
        (ev) =>
          ev.id !== excludeMeetingId &&
          slotStart < ev.endMs &&
          slotEnd > ev.startMs
      );
    },
    [eventsByDate, excludeMeetingId]
  );

  const currentOverlaps = React.useMemo(
    () => (hasSelectedValue ? checkSlotOverlaps(selectedDateKey, selectedTime) : []),
    [hasSelectedValue, selectedDateKey, selectedTime, checkSlotOverlaps]
  );

  const handleSelectDay = (dateKey: string) => {
    setBrowsingDateKey(dateKey);
    const d = parseDateKey(dateKey);
    if (d.getMonth() !== viewMonth.month || d.getFullYear() !== viewMonth.year) {
      setViewMonth({ year: d.getFullYear(), month: d.getMonth() });
    }
    const nextTime = selectedTime || '10:00';
    onChange(`${dateKey}T${nextTime}`);
  };

  const handleSelectTime = (nextTime: string) => {
    if (!nextTime) {
      if (allowClear) onChange('');
      return;
    }
    const targetDay = selectedDateKey || browsingDateKey || todayKey;
    onChange(`${targetDay}T${nextTime}`);
  };

  const handlePrevMonth = () => {
    setViewMonth((prev) => {
      if (prev.month === 0) return { year: prev.year - 1, month: 11 };
      return { year: prev.year, month: prev.month - 1 };
    });
  };

  const handleNextMonth = () => {
    setViewMonth((prev) => {
      if (prev.month === 11) return { year: prev.year + 1, month: 0 };
      return { year: prev.year, month: prev.month + 1 };
    });
  };

  const handleGoToday = () => {
    const now = new Date();
    setViewMonth({ year: now.getFullYear(), month: now.getMonth() });
    setBrowsingDateKey(todayKey);
    if (hasSelectedValue || !allowClear) {
      onChange(`${todayKey}T${selectedTime || '10:00'}`);
    }
  };

  const formattedSelectedDisplay = React.useMemo(() => {
    if (!hasSelectedValue) return null;
    const [y, m, d] = selectedDateKey.split('-');
    return `${d}/${m}/${y} às ${selectedTime}`;
  }, [hasSelectedValue, selectedDateKey, selectedTime]);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest ml-0.5 block font-sans">
          {label}
          {required && <span className="text-vela-red ml-1">*</span>}
        </label>

        <div className="flex items-center gap-3">
          {formattedSelectedDisplay ? (
            <span className="text-xs font-semibold text-white tabular-nums inline-flex items-center gap-1.5">
              <CheckCircle2 size={13} className="text-emerald-400 shrink-0" />
              <span>{formattedSelectedDisplay}</span>
            </span>
          ) : (
            <span className="text-[11px] text-zinc-500">Nenhuma data selecionada</span>
          )}

          {allowClear && hasSelectedValue && (
            <button
              type="button"
              onClick={() => onChange('')}
              className="text-[11px] font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <X size={12} />
              <span>Limpar</span>
            </button>
          )}
        </div>
      </div>

      <div className="rounded-2xl bg-white/[0.02] border border-white/[0.08] p-4 grid grid-cols-1 md:grid-cols-12 gap-5">
        {/* Left: Monthly Calendar */}
        <div className="md:col-span-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h5 className="text-sm font-bold text-white tracking-tight truncate">
              {monthTitle}
            </h5>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleGoToday}
                className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] font-semibold text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Hoje
              </button>
              <button
                type="button"
                onClick={handlePrevMonth}
                aria-label="Mês anterior"
                className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-300 hover:text-white transition-colors cursor-pointer"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Próximo mês"
                className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-300 hover:text-white transition-colors cursor-pointer"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAY_LABELS.map((wd) => (
              <div
                key={wd}
                className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 py-1"
              >
                {wd}
              </div>
            ))}

            {calendarCells.map((cell) => {
              const isSelected = cell.dateKey === activeDateKey && (hasSelectedValue || cell.dateKey === browsingDateKey);
              const isExplicitlyChosen = hasSelectedValue && cell.dateKey === selectedDateKey;
              const velaCount = cell.events.filter((e) => e.source === 'vela').length;
              const googleCount = cell.events.filter((e) => e.source === 'google').length;
              const totalCount = cell.events.length;

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() => handleSelectDay(cell.dateKey)}
                  title={
                    totalCount > 0
                      ? `${totalCount} ${totalCount === 1 ? 'marcação' : 'marcações'} neste dia`
                      : 'Dia livre'
                  }
                  className={cn(
                    'h-10 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-all duration-150 cursor-pointer relative',
                    isExplicitlyChosen
                      ? 'bg-vela-red border-vela-red text-white font-bold shadow-sm'
                      : isSelected
                      ? 'bg-white/[0.09] border-white/25 text-white font-semibold'
                      : cell.isToday
                      ? 'bg-white/[0.04] border-white/20 text-white font-semibold hover:bg-white/[0.08]'
                      : cell.inCurrentMonth
                      ? 'bg-[#121215]/70 border-white/[0.05] text-zinc-200 hover:bg-white/[0.06] hover:border-white/15'
                      : 'bg-transparent border-transparent text-zinc-600 hover:bg-white/[0.03] hover:text-zinc-400'
                  )}
                >
                  <span className="text-xs tabular-nums leading-none">{cell.dayNumber}</span>
                  <span className="h-1 flex items-center gap-0.5">
                    {velaCount > 0 && (
                      <span
                        className={cn(
                          'w-2.5 h-1 rounded-full',
                          isExplicitlyChosen ? 'bg-white' : 'bg-vela-red'
                        )}
                      />
                    )}
                    {googleCount > 0 && (
                      <span
                        className={cn(
                          'w-2.5 h-1 rounded-full',
                          isExplicitlyChosen ? 'bg-white/75' : 'bg-sky-400'
                        )}
                      />
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] text-zinc-400">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-1 rounded-full bg-vela-red" />
                Agenda Vela
              </span>
              {primaryCalendarEvents.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-1 rounded-full bg-sky-400" />
                  Google Calendar
                </span>
              )}
            </div>
            {!accessToken && (
              <span className="text-amber-400/90 text-[10px]">Calendário desligado</span>
            )}
          </div>
        </div>

        {/* Right: Selected Day's Booked Events & Time Slots */}
        <div className="md:col-span-6 md:border-l md:border-white/[0.06] md:pl-5 flex flex-col justify-between gap-4">
          {/* Booked events on active day */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <CalendarIcon size={13} className="text-vela-red shrink-0" />
                <span className="text-xs font-bold text-white truncate">
                  {activeDayTitle}
                </span>
              </div>
              <span
                className={cn(
                  'text-[11px] font-semibold tabular-nums shrink-0',
                  activeDayEvents.length > 0 ? 'text-zinc-400' : 'text-emerald-400'
                )}
              >
                {activeDayEvents.length > 0
                  ? `${activeDayEvents.length} ${activeDayEvents.length === 1 ? 'marcada' : 'marcadas'}`
                  : 'Dia livre'}
              </span>
            </div>

            {activeDayEvents.length > 0 ? (
              <div className="max-h-[144px] overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                {activeDayEvents.map((ev) => {
                  const isCurrentBeingEdited = ev.id === excludeMeetingId;
                  const isConflicting = currentOverlaps.some((c) => c.id === ev.id);
                  return (
                    <div
                      key={ev.id}
                      className={cn(
                        'px-3 py-2 rounded-xl border flex items-center justify-between gap-2.5 text-xs',
                        isConflicting
                          ? 'bg-amber-500/10 border-amber-500/30'
                          : isCurrentBeingEdited
                          ? 'bg-white/[0.06] border-white/20'
                          : 'bg-[#121215] border-white/[0.06]'
                      )}
                    >
                      <span className="font-mono text-[11px] text-zinc-300 tabular-nums shrink-0">
                        {ev.startTimeLabel}–{ev.endTimeLabel}
                      </span>
                      <span className="text-white font-medium truncate flex-1">
                        {ev.title}
                      </span>
                      <span
                        className={cn(
                          'text-[10px] font-semibold shrink-0',
                          isCurrentBeingEdited
                            ? 'text-emerald-400'
                            : ev.source === 'google'
                            ? 'text-sky-400'
                            : 'text-zinc-500'
                        )}
                      >
                        {isCurrentBeingEdited
                          ? 'Atual'
                          : ev.source === 'google'
                          ? 'Google'
                          : 'Vela'}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="px-3.5 py-4 rounded-xl border border-dashed border-white/[0.08] text-center text-xs text-zinc-500">
                Sem reuniões marcadas neste dia.
              </div>
            )}
          </div>

          {/* Quick time slots + exact time input */}
          <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
                Horário Disponível
              </span>
              <div className="flex items-center gap-2">
                <Clock size={12} className="text-zinc-500" />
                <input
                  type="time"
                  value={selectedTime}
                  onChange={(e) => handleSelectTime(e.target.value)}
                  aria-label="Hora exata da reunião"
                  className="bg-[#16161A] border border-white/10 hover:border-white/25 rounded-lg px-2.5 py-1 text-xs font-mono text-white tabular-nums focus:outline-none focus:border-vela-red/45 cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {QUICK_TIME_SLOTS.map((slot) => {
                const slotConflicts = checkSlotOverlaps(activeDateKey, slot);
                const isOccupied = slotConflicts.length > 0;
                const isSlotSelected = hasSelectedValue && selectedTime === slot;

                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => handleSelectTime(slot)}
                    title={
                      isOccupied
                        ? `Ocupado: ${slotConflicts.map((c) => c.title).join(', ')}`
                        : `Selecionar ${slot}`
                    }
                    className={cn(
                      'py-1.5 rounded-lg border text-xs font-mono tabular-nums transition-all duration-150 cursor-pointer whitespace-nowrap',
                      isSlotSelected
                        ? 'bg-vela-red border-vela-red text-white font-bold shadow-sm'
                        : isOccupied
                        ? 'bg-amber-500/[0.08] border-amber-500/25 text-amber-300/80 hover:bg-amber-500/15'
                        : 'bg-[#16161A] border-white/10 text-zinc-200 hover:border-white/25 hover:text-white'
                    )}
                  >
                    {slot}
                  </button>
                );
              })}
            </div>

            {currentOverlaps.length > 0 && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2 text-xs text-amber-300 leading-snug">
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>
                  Conflito de horário com{' '}
                  <strong className="font-semibold text-amber-200">
                    {currentOverlaps[0].title}
                  </strong>{' '}
                  ({currentOverlaps[0].startTimeLabel}–{currentOverlaps[0].endTimeLabel}).
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
