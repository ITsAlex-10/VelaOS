import React from 'react';
import { GlassCard, Badge, Button, Modal } from '../components/UI';
import { 
  Calendar as CalendarIcon, 
  Video, 
  Clock, 
  Plus,
  ExternalLink,
  Users,
  Edit3,
  Trash2,
  List,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '../lib/utils';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useBackgroundAction } from '../contexts/BackgroundActionContext';
import { ScheduleMeetingModal } from '../components/ScheduleMeetingModal';
import { EditMeetingModal } from '../components/EditMeetingModal';
import { OpenHostingerLinksButton } from '../components/HostingerPrepSelector';
import { normalizeWorkspaceEvents, toLocalDateKey } from '../components/MeetingCalendarScheduler';
import { Meeting } from '../types';

const CALENDAR_WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

export const MeetingsPage: React.FC = () => {
  const { deleteMeeting, meetings, primaryCalendarEvents } = useWorkspace();
  const { runBackgroundAction } = useBackgroundAction();
  const [showModal, setShowModal] = React.useState(false);
  const [modalInitialDate, setModalInitialDate] = React.useState<string | undefined>(undefined);
  const [editingMeeting, setEditingMeeting] = React.useState<Meeting | null>(null);
  const [meetingToDelete, setMeetingToDelete] = React.useState<{ id: string; clientName: string } | null>(null);
  const [showPreviousMeetings, setShowPreviousMeetings] = React.useState(false);
  const [viewMode, setViewMode] = React.useState<'calendar' | 'list'>('calendar');

  const todayKey = React.useMemo(() => toLocalDateKey(new Date()), []);
  const [selectedDayKey, setSelectedDayKey] = React.useState<string>(() => toLocalDateKey(new Date()));
  const [calendarMonth, setCalendarMonth] = React.useState<{ year: number; month: number }>(() => {
    const nowDate = new Date();
    return { year: nowDate.getFullYear(), month: nowDate.getMonth() };
  });

  const now = Date.now();
  const twoHoursAgo = now - 2 * 60 * 60 * 1000;
  const currentAndFutureMeetings = (meetings || []).filter(
    m => new Date(m.rawDate).getTime() >= twoHoursAgo
  );
  // Sort future/current chronologically ascending (closest upcoming first)
  currentAndFutureMeetings.sort((a, b) => new Date(a.rawDate).getTime() - new Date(b.rawDate).getTime());

  const olderMeetings = (meetings || []).filter(
    m => new Date(m.rawDate).getTime() < twoHoursAgo
  );
  // Sort older/past chronologically descending (most recent past first)
  olderMeetings.sort((a, b) => new Date(b.rawDate).getTime() - new Date(a.rawDate).getTime());

  const displayedMeetings = showPreviousMeetings 
    ? [...currentAndFutureMeetings, ...olderMeetings] 
    : currentAndFutureMeetings;

  const executeDeleteMeeting = (id: string, clientName: string) => {
    runBackgroundAction({
      title: `A eliminar agendamento com "${clientName}"...`,
      action: async () => {
        await deleteMeeting(id);
      },
      errorMessage: `Erro ao eliminar agendamento com "${clientName}".`
    });
  };

  const withMeetLinkCount = currentAndFutureMeetings.filter(m => !!m.link).length;

  const normalizedEvents = React.useMemo(
    () => normalizeWorkspaceEvents(meetings, primaryCalendarEvents),
    [meetings, primaryCalendarEvents]
  );

  const eventsByDay = React.useMemo(() => {
    const map = new Map<string, typeof normalizedEvents>();
    for (const ev of normalizedEvents) {
      const list = map.get(ev.dateKey) || [];
      list.push(ev);
      map.set(ev.dateKey, list);
    }
    return map;
  }, [normalizedEvents]);

  const meetingsById = React.useMemo(() => {
    const map = new Map<string, Meeting>();
    (meetings || []).forEach((m) => map.set(m.id, m));
    return map;
  }, [meetings]);

  const calendarCells = React.useMemo(() => {
    const first = new Date(calendarMonth.year, calendarMonth.month, 1);
    const mondayOffset = (first.getDay() + 6) % 7;
    const gridStart = new Date(calendarMonth.year, calendarMonth.month, 1 - mondayOffset);
    const cells: Array<{
      dateKey: string;
      dayNumber: number;
      inCurrentMonth: boolean;
      isToday: boolean;
      events: typeof normalizedEvents;
    }> = [];

    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const dateKey = toLocalDateKey(d);
      cells.push({
        dateKey,
        dayNumber: d.getDate(),
        inCurrentMonth: d.getMonth() === calendarMonth.month && d.getFullYear() === calendarMonth.year,
        isToday: dateKey === todayKey,
        events: eventsByDay.get(dateKey) || []
      });
    }
    return cells;
  }, [calendarMonth, todayKey, eventsByDay]);

  const calendarMonthLabel = React.useMemo(() => {
    const raw = new Date(calendarMonth.year, calendarMonth.month, 1).toLocaleDateString('pt-PT', {
      month: 'long',
      year: 'numeric'
    });
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }, [calendarMonth]);

  const selectedDayTitle = React.useMemo(() => {
    const [y, m, d] = selectedDayKey.split('-').map(Number);
    const raw = new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('pt-PT', {
      weekday: 'long',
      day: 'numeric',
      month: 'long'
    });
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }, [selectedDayKey]);

  const selectedDayEvents = React.useMemo(
    () => eventsByDay.get(selectedDayKey) || [],
    [eventsByDay, selectedDayKey]
  );

  const openScheduleModal = (dateKey?: string) => {
    setModalInitialDate(dateKey ? `${dateKey}T10:00` : undefined);
    setShowModal(true);
  };

  return (
    <div className="space-y-8 pb-12">
      {/* Header & Summary Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-display font-bold text-white tracking-tight">
            Agenda de Reuniões
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Gestão de sessões agendadas com sincronização automática no Google Calendar &amp; Meet.
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap shrink-0">
          <div className="inline-flex items-center p-1 rounded-xl bg-white/[0.03] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer',
                viewMode === 'calendar'
                  ? 'bg-vela-red text-white shadow-sm'
                  : 'text-zinc-400 hover:text-white'
              )}
            >
              <CalendarIcon size={13} />
              <span>Calendário</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer',
                viewMode === 'list'
                  ? 'bg-vela-red text-white shadow-sm'
                  : 'text-zinc-400 hover:text-white'
              )}
            >
              <List size={13} />
              <span>Lista</span>
            </button>
          </div>

          <Button
            variant="primary"
            className="px-5 py-2.5 text-xs shrink-0"
            onClick={() => openScheduleModal()}
          >
            <Plus size={15} /> Agendar Reunião
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
        <GlassCard hoverable className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">Próximas Reuniões</p>
              <p className="text-3xl font-display font-bold text-white mt-1 tabular-nums">{currentAndFutureMeetings.length}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-vela-red/10 border border-vela-red/20 flex items-center justify-center text-vela-red">
              <CalendarIcon size={18} />
            </div>
          </div>
        </GlassCard>

        <GlassCard hoverable className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">Com Link Meet</p>
              <p className="text-3xl font-display font-bold text-emerald-400 mt-1 tabular-nums">{withMeetLinkCount}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <Video size={18} />
            </div>
          </div>
        </GlassCard>

        <GlassCard hoverable className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">Realizadas / Anteriores</p>
              <p className="text-3xl font-display font-bold text-zinc-300 mt-1 tabular-nums">{olderMeetings.length}</p>
            </div>
            <div className="w-10 h-10 rounded-xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center text-zinc-400">
              <Clock size={18} />
            </div>
          </div>
        </GlassCard>
      </div>

      <div className="space-y-4">

        <ScheduleMeetingModal
          isOpen={showModal}
          onClose={() => {
            setShowModal(false);
            setModalInitialDate(undefined);
          }}
          title="Novo Agendamento Workspace"
          subtitle="Sincronização direta com Google Calendar & Meet"
          confirmLabel="Confirmar e Sincronizar"
          initialDate={modalInitialDate}
        />

        <EditMeetingModal
          meeting={editingMeeting}
          onClose={() => setEditingMeeting(null)}
        />

        <Modal 
          isOpen={!!meetingToDelete} 
          onClose={() => setMeetingToDelete(null)} 
          title="Eliminar Agendamento"
          subtitle={meetingToDelete?.clientName}
          size="sm"
        >
          {meetingToDelete && (
            <div className="space-y-5">
              <div className="p-4 bg-red-500/5 border border-red-500/20 rounded-xl space-y-2">
                <p className="text-sm text-zinc-200 leading-relaxed">
                  Tem a certeza que deseja eliminar a reunião com <span className="text-white font-semibold">"{meetingToDelete.clientName}"</span>?
                </p>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  O evento correspondente na "Agenda Vela" do Google Calendar será apagado definitivamente e esta ação não pode ser desfeita.
                </p>
              </div>
              <div className="flex items-center gap-3 pt-4 border-t border-white/[0.06]">
                <Button 
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setMeetingToDelete(null)}
                >
                  Cancelar
                </Button>
                <Button 
                  variant="primary"
                  className="flex-1 bg-red-600 hover:bg-red-500 border-red-600 text-white"
                  onClick={() => {
                    executeDeleteMeeting(meetingToDelete.id, meetingToDelete.clientName);
                    setMeetingToDelete(null);
                  }}
                >
                  Confirmar e Eliminar
                </Button>
              </div>
            </div>
          )}
        </Modal>

        {viewMode === 'calendar' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Monthly Calendar Grid */}
            <GlassCard className="lg:col-span-7 p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg font-display font-bold text-white tracking-tight">
                  {calendarMonthLabel}
                </h3>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const nowD = new Date();
                      setCalendarMonth({ year: nowD.getFullYear(), month: nowD.getMonth() });
                      setSelectedDayKey(todayKey);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-semibold text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth((prev) =>
                        prev.month === 0
                          ? { year: prev.year - 1, month: 11 }
                          : { year: prev.year, month: prev.month - 1 }
                      )
                    }
                    aria-label="Mês anterior"
                    className="p-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonth((prev) =>
                        prev.month === 11
                          ? { year: prev.year + 1, month: 0 }
                          : { year: prev.year, month: prev.month + 1 }
                      )
                    }
                    aria-label="Próximo mês"
                    className="p-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {CALENDAR_WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className="text-center text-[10px] font-bold uppercase tracking-wider text-zinc-500 py-1.5"
                  >
                    {wd}
                  </div>
                ))}

                {calendarCells.map((cell) => {
                  const isSelected = cell.dateKey === selectedDayKey;
                  const visibleEvents = cell.events.slice(0, 2);
                  const extraCount = cell.events.length - visibleEvents.length;

                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      onClick={() => {
                        setSelectedDayKey(cell.dateKey);
                        const [y, m] = cell.dateKey.split('-').map(Number);
                        if (y !== calendarMonth.year || m - 1 !== calendarMonth.month) {
                          setCalendarMonth({ year: y, month: m - 1 });
                        }
                      }}
                      className={cn(
                        'min-h-[74px] sm:min-h-[92px] p-1.5 sm:p-2 rounded-xl border text-left flex flex-col justify-between transition-all duration-150 cursor-pointer overflow-hidden',
                        isSelected
                          ? 'bg-vela-red/12 border-vela-red/60 shadow-sm'
                          : cell.isToday
                          ? 'bg-white/[0.04] border-white/25 hover:bg-white/[0.07]'
                          : cell.inCurrentMonth
                          ? 'bg-[#121215]/80 border-white/[0.06] hover:bg-white/[0.04] hover:border-white/15'
                          : 'bg-transparent border-white/[0.02] opacity-45 hover:opacity-75'
                      )}
                    >
                      <div className="flex items-center justify-between gap-1 w-full">
                        <span
                          className={cn(
                            'text-xs font-bold tabular-nums leading-none',
                            isSelected
                              ? 'text-vela-red'
                              : cell.isToday
                              ? 'text-white'
                              : cell.inCurrentMonth
                              ? 'text-zinc-200'
                              : 'text-zinc-500'
                          )}
                        >
                          {cell.dayNumber}
                        </span>
                        {cell.events.length > 0 && (
                          <span className="text-[10px] font-mono font-semibold text-zinc-400 tabular-nums">
                            {cell.events.length}
                          </span>
                        )}
                      </div>

                      <div className="space-y-1 w-full mt-1">
                        {visibleEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className={cn(
                              'px-1.5 py-0.5 rounded text-[10px] leading-tight truncate font-medium',
                              ev.source === 'vela'
                                ? 'bg-vela-red/20 text-red-200 border border-vela-red/25'
                                : 'bg-sky-500/15 text-sky-200 border border-sky-500/20'
                            )}
                          >
                            <span className="font-mono tabular-nums mr-1 hidden sm:inline">
                              {ev.startTimeLabel}
                            </span>
                            <span>{ev.title.replace(/^Reunião:\s*/i, '')}</span>
                          </div>
                        ))}
                        {extraCount > 0 && (
                          <p className="text-[9px] font-semibold text-zinc-400 pl-1 tabular-nums">
                            +{extraCount} mais
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-white/[0.06] text-[11px] text-zinc-400">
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
            </GlassCard>

            {/* Selected Day Detail Panel */}
            <GlassCard className="lg:col-span-5 p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-white/[0.06]">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-500">
                    Agenda do Dia
                  </p>
                  <h3 className="text-base font-display font-bold text-white tracking-tight mt-0.5 truncate">
                    {selectedDayTitle}
                  </h3>
                </div>
                <Button
                  variant="primary"
                  className="px-3.5 py-2 text-[11px] shrink-0"
                  onClick={() => openScheduleModal(selectedDayKey)}
                >
                  <Plus size={13} />
                  <span>Agendar neste dia</span>
                </Button>
              </div>

              {selectedDayEvents.length > 0 ? (
                <div className="space-y-3">
                  {selectedDayEvents.map((ev) => {
                    const fullMeeting = meetingsById.get(ev.id);
                    const isUpcoming = ev.startMs >= twoHoursAgo;

                    return (
                      <div
                        key={ev.id}
                        className="p-4 rounded-xl bg-white/[0.025] border border-white/[0.07] space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 text-xs text-zinc-400 tabular-nums font-mono">
                              <Clock size={12} className={ev.source === 'vela' ? 'text-vela-red' : 'text-sky-400'} />
                              <span>{ev.startTimeLabel} – {ev.endTimeLabel}</span>
                              <span className="text-zinc-600">·</span>
                              <span className={ev.source === 'vela' ? 'text-zinc-400 font-sans' : 'text-sky-400 font-sans'}>
                                {ev.source === 'vela' ? 'Agenda Vela' : 'Google Calendar'}
                              </span>
                            </div>
                            <h4 className="text-sm font-bold text-white leading-snug">
                              {ev.title}
                            </h4>
                          </div>
                        </div>

                        {fullMeeting?.hostingerLinks && fullMeeting.hostingerLinks.length > 0 && (
                          <p className="text-[11px] text-violet-300/80 truncate">
                            Sites Hostinger: {fullMeeting.hostingerLinks.map(l => `${l.entityName} (${l.projectName})`).join(' · ')}
                          </p>
                        )}

                        {fullMeeting && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                            {fullMeeting.link && (
                              <Button
                                variant="primary"
                                className="px-3 py-1.5 text-[11px]"
                                onClick={() => window.open(fullMeeting.link, '_blank')}
                              >
                                <span>Entrar Meet</span>
                                <ExternalLink size={11} />
                              </Button>
                            )}
                            <OpenHostingerLinksButton links={fullMeeting.hostingerLinks} />
                            {isUpcoming && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setEditingMeeting(fullMeeting)}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] text-zinc-300 hover:text-emerald-400 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Edit3 size={12} />
                                  <span>Editar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMeetingToDelete({ id: fullMeeting.id, clientName: fullMeeting.clientName })}
                                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-red-500/15 border border-white/[0.06] text-zinc-400 hover:text-red-400 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  <Trash2 size={12} />
                                  <span>Eliminar</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="py-12 px-4 text-center border border-dashed border-white/[0.08] rounded-xl space-y-2.5">
                  <CalendarIcon size={26} strokeWidth={1.3} className="mx-auto text-zinc-600" />
                  <p className="text-xs font-medium text-zinc-400">
                    Dia livre — nenhuma reunião marcada.
                  </p>
                  <button
                    type="button"
                    onClick={() => openScheduleModal(selectedDayKey)}
                    className="text-xs font-semibold text-vela-red hover:text-vela-red/80 transition-colors cursor-pointer"
                  >
                    + Agendar reunião para este dia
                  </button>
                </div>
              )}
            </GlassCard>
          </div>
        ) : (
          <div className="space-y-4">
            {meetings.length > 0 ? (
              <div className="space-y-4">
                {displayedMeetings.length > 0 ? (
                  displayedMeetings.map((meeting, i) => {
                    const isUpcoming = new Date(meeting.rawDate).getTime() >= twoHoursAgo;
                    return (
                      <motion.div
                        key={meeting.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.04 }}
                      >
                        <GlassCard hoverable className="p-5 sm:p-6">
                          <div className="flex flex-col md:flex-row md:items-center gap-5 md:gap-6">
                            {/* Date/Time Block */}
                            <div className="md:w-32 shrink-0 md:border-r md:border-white/[0.06] md:pr-6 flex md:flex-col items-baseline md:items-start justify-between gap-2">
                              <div>
                                <p className="text-[10px] text-zinc-500 font-bold uppercase tracking-wider">Data</p>
                                <p className="text-xl font-display font-bold text-white tracking-tight tabular-nums leading-tight mt-0.5">
                                  {meeting.date.split(' ')[0]}
                                </p>
                                <p className="text-xs text-zinc-400 font-medium">
                                  {meeting.date.split(' ').slice(1).join(' ')}
                                </p>
                              </div>
                              <div className="inline-flex items-center gap-1.5 text-xs font-mono text-zinc-300 tabular-nums md:mt-2">
                                <Clock size={12} className="text-vela-red" />
                                <span>{meeting.time}</span>
                              </div>
                            </div>

                            {/* Info Block */}
                            <div className="flex-1 min-w-0 space-y-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant={isUpcoming ? 'primary' : 'default'}>
                                  {meeting.type === 'Discovery' ? 'Descoberta' :
                                   meeting.type === 'Proposal' ? 'Proposta' :
                                   meeting.type === 'Delivery' ? 'Entrega' : meeting.type}
                                </Badge>
                                {!isUpcoming && (
                                  <Badge variant="default">Anterior</Badge>
                                )}
                              </div>

                              <h3 className="text-lg font-bold text-white tracking-tight truncate">
                                {meeting.clientName}
                              </h3>

                              <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
                                <button
                                  type="button"
                                  disabled={!meeting.link}
                                  onClick={() => meeting.link && window.open(meeting.link, '_blank')}
                                  className="inline-flex items-center gap-1.5 hover:text-white hover:-translate-y-[1px] disabled:hover:translate-y-0 transition-all duration-150 disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Video size={14} className="text-vela-red" />
                                  <span>{meeting.link ? 'Entrar no Google Meet' : 'Sem link de vídeo'}</span>
                                </button>
                                <span className="text-zinc-700">·</span>
                                <button
                                  type="button"
                                  onClick={() => window.open('https://calendar.google.com', '_blank')}
                                  className="inline-flex items-center gap-1.5 hover:text-white hover:-translate-y-[1px] transition-all duration-150"
                                >
                                  <Users size={14} className="text-zinc-500" />
                                  <span>Google Calendar</span>
                                </button>
                              </div>
                              {meeting.hostingerLinks && meeting.hostingerLinks.length > 0 && (
                                <p className="text-[11px] text-violet-300/80 truncate">
                                  Sites Hostinger: {meeting.hostingerLinks.map(l => `${l.entityName} (${l.projectName})`).join(' · ')}
                                </p>
                              )}
                            </div>

                            {/* Action Block */}
                            <div className="flex flex-wrap sm:flex-nowrap md:flex-col items-center md:items-end gap-2 shrink-0 md:pl-4 md:border-l md:border-white/[0.06]">
                              <Button
                                variant={meeting.link ? 'primary' : 'secondary'}
                                disabled={!meeting.link}
                                className="px-4 py-2 text-[11px] w-full sm:w-auto"
                                onClick={() => meeting.link && window.open(meeting.link, '_blank')}
                              >
                                <span>Entrar Agora</span>
                                <ExternalLink size={12} />
                              </Button>

                              <OpenHostingerLinksButton
                                links={meeting.hostingerLinks}
                                className="w-full sm:w-auto"
                              />

                              {isUpcoming && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingMeeting(meeting)}
                                    className="px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.06] hover:border-white/[0.15] text-zinc-400 hover:text-emerald-400 text-[11px] font-semibold hover:-translate-y-[1px] active:translate-y-0 transition-all duration-150 inline-flex items-center gap-1"
                                    title="Editar Reunião e Links Hostinger"
                                  >
                                    <Edit3 size={12} />
                                    <span>Editar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setMeetingToDelete({ id: meeting.id, clientName: meeting.clientName })}
                                    className="px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-red-500/15 border border-white/[0.06] hover:border-red-500/25 text-zinc-400 hover:text-red-400 text-[11px] font-semibold hover:-translate-y-[1px] active:translate-y-0 transition-all duration-150 inline-flex items-center gap-1"
                                    title="Eliminar Reunião"
                                  >
                                    <Trash2 size={12} />
                                    <span>Eliminar</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        </GlassCard>
                      </motion.div>
                    );
                  })
                ) : (
                  <div className="py-12 text-center border border-dashed border-white/[0.08] rounded-2xl">
                    <p className="text-xs font-medium text-zinc-400">Nenhuma reunião futura ou recente agendada.</p>
                  </div>
                )}

                {olderMeetings.length > 0 && (
                  <div className="flex justify-center pt-2">
                    <Button
                      variant="secondary"
                      onClick={() => setShowPreviousMeetings(!showPreviousMeetings)}
                      className="text-xs py-2 px-5"
                    >
                      {showPreviousMeetings ? 'Ocultar anteriores' : `Ver anteriores (${olderMeetings.length})`}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-20 border border-dashed border-white/[0.08] rounded-2xl text-center px-6">
                <CalendarIcon size={40} strokeWidth={1.25} className="mb-3 text-zinc-600" />
                <p className="text-sm font-semibold text-white">O seu calendário está vazio</p>
                <p className="text-xs text-zinc-500 mt-1">Agende uma reunião para sincronizar automaticamente com o Google Meet.</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
