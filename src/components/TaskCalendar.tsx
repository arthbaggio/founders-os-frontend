// O calendário das Tarefas: a semana do Google Agenda com as tarefas encaixadas por cima.
//
// À esquerda, as tarefas sem horário: arrastar uma para a grade cria um bloco de 30 min
// (puxar a borda de baixo muda a duração); "Agendar" põe na primeira janela livre.
// Cada bloco vira um evento de verdade no Google Agenda (o servidor sincroniza); aqui ele
// aparece hachurado, e o evento do Google que é dele não aparece de novo.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgendaEvent, AgendaState } from "../../server/agenda";
import { css } from "../css";
import { Svg } from "./Icons";
import { useLogin } from "./Agenda";
import {
  addDays,
  areaColorOf,
  cap,
  clock,
  colorOf,
  Face,
  FAINT,
  GOLD,
  GREEN,
  hoursText,
  isBusy,
  MONO,
  MUTED,
  PANEL,
  pad,
  RED,
  slotLabel,
  SOFT,
  startMs,
  startText,
  TEXT,
  todayYmd,
  ymdOf,
  type Agent,
  type Status,
  type Task,
} from "./taskKit";

type Data = { state: AgendaState; events: AgendaEvent[]; errors: string[]; writable?: boolean; warning?: string };
type Props = {
  tasks: Task[];
  agents: Agent[];
  onSchedule: (id: string, start: string, minutes?: number) => void;
  onUnschedule: (id: string) => void;
  onMove: (id: string, status: Status) => void;
  onSelect: (id: string) => void;
};

const HOUR_PX = 52;
const MIN = 60000;
const DAY = 86400000;
// O expediente das "janelas livres" e do "Agendar".
const WORK_START = 8 * 60;
const WORK_END = 20 * 60;
const SLOT = 30;
const NOW_COLOR = "oklch(0.8 0.14 62)";
const HATCH = "repeating-linear-gradient(135deg, oklch(1 0 0 / 4.5%) 0 5px, transparent 5px 10px)";
const GOOGLE_NEW = "https://calendar.google.com/calendar/r/eventedit";
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const snap = (minutes: number, step = 15) => Math.round(minutes / step) * step;
const mondayOf = (ymd: string) => {
  const date = new Date(ymd + "T12:00:00");
  return addDays(ymd, -((date.getDay() + 6) % 7));
};
const midnight = (ymd: string) => new Date(ymd + "T00:00:00").getTime();
const isoWeek = (ymd: string) => {
  const date = new Date(ymd + "T12:00:00");
  date.setDate(date.getDate() + 3 - ((date.getDay() + 6) % 7));
  const first = new Date(date.getFullYear(), 0, 4);
  return 1 + Math.round(((date.getTime() - first.getTime()) / DAY - 3 + ((first.getDay() + 6) % 7)) / 7);
};
const store = {
  get: (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set: (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch {}
  },
};

// Quem se cruza divide a largura, como no Google Agenda.
type Item = { key: string; start: number; end: number; event?: AgendaEvent; task?: Task };
function layout(items: Item[]) {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: (Item & { col: number; cols: number })[] = [];
  let group: (Item & { col: number; cols: number })[] = [];
  let ends: number[] = [];
  let groupEnd = -Infinity;
  const flush = () => {
    for (const one of group) one.cols = ends.length || 1;
    out.push(...group);
    group = [];
    ends = [];
  };
  for (const item of sorted) {
    const end = Math.max(item.end, item.start + 20 * MIN);
    if (item.start >= groupEnd) {
      flush();
      groupEnd = -Infinity;
    }
    let col = ends.findIndex((at) => at <= item.start);
    if (col < 0) col = ends.push(end) - 1;
    else ends[col] = end;
    group.push({ ...item, col, cols: 1 });
    groupEnd = Math.max(groupEnd, end);
  }
  flush();
  return out;
}

// As janelas livres de um dia (no expediente, a partir de agora se for hoje).
function freeWindows(ymd: string, busy: { start: number; end: number }[], now: number, min = SLOT) {
  const base = midnight(ymd);
  let from = base + WORK_START * MIN;
  const to = base + WORK_END * MIN;
  if (ymd === ymdOf(new Date(now))) from = Math.max(from, base + Math.ceil((now - base) / (15 * MIN)) * 15 * MIN);
  const out: { start: number; end: number }[] = [];
  const list = busy.filter((one) => one.end > from && one.start < to).sort((a, b) => a.start - b.start);
  let at = from;
  for (const one of list) {
    if (one.start - at >= min * MIN) out.push({ start: at, end: one.start });
    at = Math.max(at, one.end);
  }
  if (to - at >= min * MIN) out.push({ start: at, end: to });
  return out;
}

export function TaskCalendar({ tasks, agents, onSchedule, onUnschedule, onMove, onSelect }: Props) {
  const today = todayYmd();
  const [now, setNow] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const [weekend, setWeekend] = useState(() => {
    const saved = store.get("fos-cal-weekend");
    return saved ? saved === "1" : [0, 6].includes(new Date().getDay());
  });
  const [google, setGoogle] = useState(() => store.get("fos-cal-google") !== "0");
  const [data, setData] = useState<Data | null>(null);
  const [drag, setDrag] = useState<{ id: string; grab: number } | null>(null);
  const [hint, setHint] = useState<{ day: string; minute: number; minutes: number } | null>(null);
  const [overList, setOverList] = useState(false);
  const [resize, setResize] = useState<{ id: string; minutes: number } | null>(null);
  const [notice, setNotice] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  const monday = addDays(mondayOf(today), offset * 7);
  const days = Array.from({ length: weekend ? 7 : 5 }, (_, i) => addDays(monday, i));
  const from = midnight(monday);
  const to = midnight(addDays(monday, 7));

  const load = useCallback(
    (fresh = false) => {
      fetch(`/api/agenda?from=${from}&to=${to}${fresh ? "&fresh=1" : ""}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((next: Data | null) => next && setData(next))
        .catch(() => null);
    },
    [from, to],
  );
  useEffect(() => {
    load();
    const timer = window.setInterval(() => (setNow(Date.now()), load()), 60000);
    return () => window.clearInterval(timer);
  }, [load]);
  const { busy: logging, error: loginError, login } = useLogin(load);

  // Abre na hora de agora (ou às 7h30), sem cortar o começo do dia.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const d = new Date();
    const minute = offset === 0 ? Math.max(7 * 60 + 30, d.getHours() * 60 + d.getMinutes() - 120) : 7 * 60 + 30;
    el.scrollTop = (minute / 60) * HOUR_PX;
  }, [offset]);

  const events = useMemo(() => (google && data?.state === "ready" ? data.events.filter((one) => !one.task) : []), [data, google]);
  const scheduled = tasks.filter((one) => one.start);
  const agentOf = (task: Task) => (task.agent ? agents.find((one) => one.name === task.agent) : undefined);
  const minutesOf = (task: Task) => (resize?.id === task.id ? resize.minutes : task.minutes);

  // O que está ocupado num dia: eventos do Google (com horário) e tarefas com bloco.
  const busyOn = (ymd: string, skip?: string) => {
    const start = midnight(ymd);
    const end = start + DAY;
    return [
      ...events.filter((one) => !one.allDay && one.start < end && one.end > start).map((one) => ({ start: one.start, end: one.end })),
      ...scheduled.filter((one) => one.id !== skip && one.start.startsWith(ymd)).map((one) => ({ start: startMs(one.start), end: startMs(one.start) + one.minutes * MIN })),
    ];
  };

  // As tarefas da lista: o que não tem horário (Hoje e Depois) e o que já tem.
  const open = tasks.filter((one) => one.status !== "feito" && one.status !== "depois");
  const loose = open.filter((one) => !one.start && one.status !== "revisao");
  const forToday = loose.filter((one) => one.status === "fazendo" || (one.due && one.due <= today));
  const forLater = loose.filter((one) => !forToday.includes(one));
  const withTime = open.filter((one) => one.start && startMs(one.start) + one.minutes * MIN > now - DAY).sort((a, b) => a.start.localeCompare(b.start));
  const weekMinutes = scheduled.filter((one) => one.status !== "feito" && startMs(one.start) >= from && startMs(one.start) < to).reduce((sum, one) => sum + one.minutes, 0);

  // A primeira janela de 30 min, de hoje em diante, nos dias desta semana.
  const agendar = (task: Task) => {
    setNotice("");
    for (const ymd of days) {
      if (ymd < today) continue;
      const slot = freeWindows(ymd, busyOn(ymd, task.id), now)[0];
      if (slot) return onSchedule(task.id, startText(slot.start), task.minutes || SLOT);
    }
    setNotice(offset === 0 ? "Sem janela de 30 min livre até o fim desta semana. Arraste para a semana que vem." : "Sem janela de 30 min livre nesta semana.");
  };

  const focusDay = days.includes(today) ? today : days[0];
  const windows = freeWindows(focusDay, busyOn(focusDay), now);

  // Arrastar sobre um dia: onde o bloco vai cair (de 15 em 15 min).
  const minuteAt = (event: React.DragEvent | PointerEvent, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    return ((event.clientY - rect.top) / HOUR_PX) * 60;
  };
  const dayDrop = (ymd: string) => ({
    onDragOver: (event: React.DragEvent) => {
      if (!drag) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const task = tasks.find((one) => one.id === drag.id);
      const minutes = task?.start ? task.minutes : SLOT;
      const minute = Math.min(24 * 60 - minutes, Math.max(0, snap(minuteAt(event, event.currentTarget as HTMLElement) - drag.grab)));
      if (!hint || hint.day !== ymd || hint.minute !== minute) setHint({ day: ymd, minute, minutes });
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) setHint((was) => (was?.day === ymd ? null : was));
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      if (drag && hint) {
        const task = tasks.find((one) => one.id === drag.id);
        onSchedule(drag.id, `${hint.day} ${pad(Math.floor(hint.minute / 60))}:${pad(hint.minute % 60)}`, task?.start ? task.minutes : SLOT);
      }
      setDrag(null);
      setHint(null);
    },
  });
  const dragTask = (task: Task, grab = () => 0) => ({
    draggable: true,
    onDragStart: (event: React.DragEvent) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", task.title);
      setDrag({ id: task.id, grab: grab() });
    },
    onDragEnd: () => (setDrag(null), setHint(null), setOverList(false)),
  });

  // Puxar a borda de baixo de um bloco muda a duração (de 15 em 15 min).
  const startResize = (task: Task, event: React.PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const top = startMs(task.start);
    const column = (event.currentTarget as HTMLElement).closest("[data-day]") as HTMLElement;
    const base = midnight(task.start.slice(0, 10));
    let minutes = task.minutes;
    const move = (e: PointerEvent) => {
      const end = minuteAt(e, column);
      minutes = Math.max(15, Math.min(24 * 60 - (top - base) / MIN, snap(end - (top - base) / MIN)));
      setResize({ id: task.id, minutes });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setResize(null);
      if (minutes !== task.minutes) onSchedule(task.id, task.start, minutes);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const allDay = events.filter((one) => one.allDay);
  const weekLabel = (() => {
    const a = new Date(days[0] + "T12:00:00");
    const b = new Date(days[days.length - 1] + "T12:00:00");
    return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}` : `${a.getDate()} ${MONTHS[a.getMonth()]} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  })();
  const problem = data?.warning || (google && data?.errors?.length ? data.errors[0] : "") || loginError;

  const listRow = (task: Task, timed = false) => {
    const agent = agentOf(task);
    return (
      <div
        key={task.id}
        {...dragTask(task)}
        className="m-card"
        onClick={(event) => !(event.target as HTMLElement).closest("button") && onSelect(task.id)}
        style={css(`display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 6px; border-radius: 10px; border: 1px solid oklch(1 0 0 / 8%); background: oklch(1 0 0 / 3%); cursor: grab; opacity: ${drag?.id === task.id ? 0.4 : 1}`)}
      >
        <span style={css(`flex: none; display: grid; color: ${FAINT}`)}>
          <Svg size={12}>
            <path d="M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01"></path>
          </Svg>
        </span>
        <span style={css("flex: 1; min-width: 0")}>
          <span style={css(`display: block; font-size: 12.5px; font-weight: 500; line-height: 1.35; color: ${TEXT}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis`)}>{task.title}</span>
          <span style={css(`display: flex; align-items: center; gap: 5px; margin-top: 2px; font-size: 10.5px; letter-spacing: 0.08em; text-transform: uppercase; color: ${FAINT}; white-space: nowrap; overflow: hidden`)}>
            {agent ? (
              <span style={css(`display: inline-flex; align-items: center; gap: 4px; color: ${colorOf(agent)}`)}>
                <Face agent={agent} size={13} />
                {agent.name}
              </span>
            ) : task.area ? (
              <>
                <span style={css(`width: 5px; height: 5px; border-radius: 99px; background: ${areaColorOf(task.area)}`)}></span>
                {task.area}
              </>
            ) : (
              "Você"
            )}
            {timed && <span>· {hoursText(task.minutes)}</span>}
          </span>
        </span>
        {timed ? (
          <span style={css(`flex: none; ${MONO}; font-size: 10.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: ${GOLD}`)}>{slotLabel(task.start)}</span>
        ) : (
          <button
            className="b-btn c-act"
            onClick={() => agendar(task)}
            title="Pôr na primeira janela livre de 30 min"
            style={css(`flex: none; height: 24px; padding: 0 8px; border-radius: 7px; border: 1px solid oklch(1 0 0 / 12%); background: oklch(1 0 0 / 3%); font: inherit; font-size: 10px; font-weight: 650; letter-spacing: 0.12em; text-transform: uppercase; color: ${SOFT}; cursor: pointer`)}
          >
            Agendar
          </button>
        )}
      </div>
    );
  };
  const groupLabel = (label: string) => <div style={css(`margin: 12px 4px 6px; font-size: 10px; font-weight: 650; letter-spacing: 0.18em; text-transform: uppercase; color: ${FAINT}`)}>{label}</div>;

  return (
    <div style={css("flex: 1; min-height: 0; display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 12px")}>
      {/* À esquerda: as tarefas para encaixar e as janelas livres */}
      <aside style={css("min-height: 0; display: flex; flex-direction: column; gap: 10px")}>
        <section
          onDragOver={(event) => {
            const task = drag && tasks.find((one) => one.id === drag.id);
            if (!task?.start) return;
            event.preventDefault();
            setOverList(true);
          }}
          onDragLeave={(event) => !(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node) && setOverList(false)}
          onDrop={(event) => {
            event.preventDefault();
            if (drag) onUnschedule(drag.id);
            setDrag(null);
            setOverList(false);
          }}
          style={css(PANEL + `; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; ${overList ? `border: 1px solid color-mix(in oklch, ${GOLD} 55%, transparent)` : ""}`)}
        >
          <div style={css("flex: none; display: flex; align-items: center; gap: 8px; height: 42px; padding: 0 12px")}>
            <span style={css(`display: grid; color: ${SOFT}`)}>
              <Svg size={14}>
                <path d="M5 5h14v14H5zM9 12l2 2 4-4"></path>
              </Svg>
            </span>
            <span style={css("font-size: 10.5px; font-weight: 650; letter-spacing: 0.18em; text-transform: uppercase")}>Tarefas</span>
            <span style={css(`min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; display: grid; place-items: center; border-radius: 6px; background: oklch(1 0 0 / 6%); font-size: 10.5px; font-weight: 600; color: ${SOFT}`)}>{loose.length}</span>
            <span style={css(`margin-left: auto; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: ${FAINT}`)}>{overList ? "Soltar para tirar" : "Arraste para a grade"}</span>
          </div>
          <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; padding: 0 10px 10px")}>
            {!open.length && <div style={css(`padding: 14px 4px; font-size: 12.5px; color: ${FAINT}`)}>Nenhuma tarefa aberta.</div>}
            {forToday.length > 0 && groupLabel("Hoje")}
            <div style={css("display: flex; flex-direction: column; gap: 6px")}>{forToday.map((task) => listRow(task))}</div>
            {forLater.length > 0 && groupLabel("Depois")}
            <div style={css("display: flex; flex-direction: column; gap: 6px")}>{forLater.map((task) => listRow(task))}</div>
            {withTime.length > 0 && groupLabel("Com horário")}
            <div style={css("display: flex; flex-direction: column; gap: 6px")}>{withTime.map((task) => listRow(task, true))}</div>
            {notice && <div style={css(`margin-top: 10px; padding: 8px 10px; border-radius: 8px; background: color-mix(in oklch, ${GOLD} 8%, transparent); font-size: 12px; line-height: 1.45; color: ${GOLD}`)}>{notice}</div>}
          </div>
          <div style={css(`flex: none; display: flex; justify-content: space-between; padding: 9px 12px; border-top: 1px solid oklch(1 0 0 / 7%); font-size: 10px; letter-spacing: 0.12em; text-transform: uppercase; color: ${FAINT}`)}>
            <span>
              A encaixar <b style={css(`color: ${SOFT}`)}>{hoursText(loose.reduce((sum, one) => sum + (one.minutes || SLOT), 0))}</b>
            </span>
            <span>
              Na semana <b style={css(`color: ${SOFT}`)}>{hoursText(weekMinutes)}</b>
            </span>
          </div>
        </section>

        <section style={css(PANEL + "; flex: none; padding: 0 12px 10px")}>
          <div style={css("display: flex; align-items: center; gap: 8px; height: 40px")}>
            <span style={css(`display: grid; color: ${SOFT}`)}>
              <Svg size={14}>
                <path d="M12 7v5l3 2M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z"></path>
              </Svg>
            </span>
            <span style={css("font-size: 10.5px; font-weight: 650; letter-spacing: 0.18em; text-transform: uppercase")}>Janelas livres</span>
            <span style={css(`height: 18px; padding: 0 5px; display: grid; place-items: center; border-radius: 6px; background: oklch(1 0 0 / 6%); font-size: 10.5px; font-weight: 600; color: ${SOFT}`)}>{hoursText(windows.reduce((sum, one) => sum + (one.end - one.start) / MIN, 0))}</span>
            <span style={css(`margin-left: auto; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: ${FAINT}`)}>
              {WEEKDAYS[new Date(focusDay + "T12:00:00").getDay()]} {Number(focusDay.slice(8))}
            </span>
          </div>
          {!windows.length && <div style={css(`padding: 2px 0 4px; font-size: 12px; color: ${FAINT}`)}>Nenhuma janela de 30 min ou mais.</div>}
          <div style={css("display: flex; flex-direction: column; gap: 4px")}>
            {windows.slice(0, 5).map((one) => (
              <div
                key={one.start}
                onDragOver={(event) => drag && event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (drag) onSchedule(drag.id, startText(one.start), tasks.find((t) => t.id === drag.id)?.minutes || SLOT);
                  setDrag(null);
                  setHint(null);
                }}
                title="Solte uma tarefa aqui para pôr no começo desta janela"
                style={css(`display: flex; justify-content: space-between; padding: 6px 8px; border-radius: 8px; border: 1px dashed oklch(1 0 0 / ${drag ? "22%" : "9%"}); ${MONO}; font-size: 11.5px; color: ${SOFT}`)}
              >
                <span>
                  {clock(one.start)} – {clock(one.end)}
                </span>
                <span style={css(`color: ${FAINT}`)}>{hoursText((one.end - one.start) / MIN)}</span>
              </div>
            ))}
          </div>
        </section>
      </aside>

      {/* A semana */}
      <section style={css(PANEL + "; min-height: 0; display: flex; flex-direction: column; overflow: hidden")}>
        <div style={css("flex: none; display: flex; align-items: center; gap: 8px; min-height: 46px; padding: 6px 10px 6px 14px; border-bottom: 1px solid oklch(1 0 0 / 7%); flex-wrap: wrap")}>
          <span style={css(`${MONO}; font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: ${TEXT}`)}>{weekLabel}</span>
          <span style={css(`${MONO}; font-size: 10.5px; letter-spacing: 0.12em; text-transform: uppercase; color: ${FAINT}`)}>semana {isoWeek(monday)}</span>
          {problem && (
            <span title={problem} style={css(`max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; color: ${RED}`)}>
              {problem}
            </span>
          )}
          <span style={css("flex: 1")}></span>
          {data?.state === "ready" && !data.writable && (
            <button className="b-btn" disabled={logging} onClick={() => login()} title="O login atual do Google é só de leitura. Entre de novo para o app criar os eventos das tarefas." style={css(chip(true, GOLD))}>
              {logging ? "Esperando o Google…" : "Permitir criar eventos"}
            </button>
          )}
          {data?.state === "login" && (
            <button className="b-btn" disabled={logging} onClick={() => login()} style={css(chip(true, GOLD))}>
              {logging ? "Esperando o Google…" : "Entrar com Google"}
            </button>
          )}
          {data?.state === "setup" && <span style={css(`font-size: 11.5px; color: ${FAINT}`)}>Ligue o Google no widget Agenda da tela inicial</span>}
          <button className="b-btn" onClick={() => (setGoogle((was) => !was), store.set("fos-cal-google", google ? "0" : "1"))} style={css(chip(google))}>
            <span style={css(`width: 6px; height: 6px; border-radius: 99px; background: ${google && data?.state === "ready" ? GREEN : FAINT}`)}></span>
            Google Agenda
          </button>
          <button className="b-btn" onClick={() => (setWeekend((was) => !was), store.set("fos-cal-weekend", weekend ? "0" : "1"))} style={css(chip(weekend))}>
            Fim de semana
          </button>
          <button className="b-btn" onClick={() => setOffset(0)} style={css(chip(offset === 0))}>
            Hoje
          </button>
          <button className="b-btn c-act" aria-label="Semana anterior" onClick={() => setOffset((was) => was - 1)} style={css(ICON_BTN)}>
            <Svg size={14}>
              <path d="M15 6l-6 6 6 6"></path>
            </Svg>
          </button>
          <button className="b-btn c-act" aria-label="Próxima semana" onClick={() => setOffset((was) => was + 1)} style={css(ICON_BTN)}>
            <Svg size={14}>
              <path d="M9 6l6 6-6 6"></path>
            </Svg>
          </button>
          <button className="b-btn c-act" onClick={() => window.open(GOOGLE_NEW, "_blank", "noopener,noreferrer")} title="Criar um evento no Google Agenda" style={css(`height: 28px; padding: 0 9px; border: 0; border-radius: 8px; background: transparent; font: inherit; font-size: 10.5px; font-weight: 650; letter-spacing: 0.14em; text-transform: uppercase; color: ${GOLD}; cursor: pointer`)}>
            + Evento
          </button>
        </div>

        {/* Os dias */}
        <div style={css(`flex: none; display: grid; grid-template-columns: 52px repeat(${days.length}, minmax(0, 1fr)); border-bottom: 1px solid oklch(1 0 0 / 7%)`)}>
          <span style={css(`align-self: end; padding: 0 0 6px 8px; ${MONO}; font-size: 9.5px; color: ${FAINT}`)}>GMT{-new Date().getTimezoneOffset() / 60 >= 0 ? "+" : ""}{-new Date().getTimezoneOffset() / 60}</span>
          {days.map((ymd) => {
            const date = new Date(ymd + "T12:00:00");
            const isToday = ymd === today;
            return (
              <div key={ymd} style={css(`padding: 9px 0 8px; text-align: center; border-left: 1px solid oklch(1 0 0 / 6%); ${isToday ? `box-shadow: inset 0 -2px 0 ${NOW_COLOR}` : ""}`)}>
                <span style={css(`${MONO}; font-size: 10.5px; letter-spacing: 0.14em; text-transform: uppercase; color: ${isToday ? NOW_COLOR : FAINT}`)}>{WEEKDAYS[date.getDay()]}</span>{" "}
                <span style={css(`font-size: 15px; font-weight: 600; color: ${isToday ? TEXT : SOFT}`)}>{date.getDate()}</span>
              </div>
            );
          })}
        </div>
        {allDay.length > 0 && (
          <div style={css(`flex: none; display: grid; grid-template-columns: 52px repeat(${days.length}, minmax(0, 1fr)); border-bottom: 1px solid oklch(1 0 0 / 7%)`)}>
            <span style={css(`padding: 5px 0 0 8px; ${MONO}; font-size: 9.5px; color: ${FAINT}`)}>DIA</span>
            {days.map((ymd) => (
              <div key={ymd} style={css("display: flex; flex-direction: column; gap: 2px; padding: 3px; border-left: 1px solid oklch(1 0 0 / 6%)")}>
                {allDay
                  .filter((one) => one.start < midnight(ymd) + DAY && one.end > midnight(ymd))
                  .map((one) => (
                    <button key={one.id} className="b-btn" onClick={() => one.url && window.open(one.url, "_blank", "noopener,noreferrer")} title={one.title} style={css(`height: 20px; padding: 0 6px; border: 0; border-radius: 5px; background: color-mix(in oklch, ${one.color} 22%, transparent); font: inherit; font-size: 11px; text-align: left; color: ${TEXT}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer`)}>
                      {one.title}
                    </button>
                  ))}
              </div>
            ))}
          </div>
        )}

        {/* A grade das horas */}
        <div ref={scroller} className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden")}>
          <div style={css(`position: relative; display: grid; grid-template-columns: 52px repeat(${days.length}, minmax(0, 1fr)); height: ${24 * HOUR_PX}px`)}>
            <div style={css("position: relative")}>
              {Array.from({ length: 23 }, (_, i) => (
                <span key={i} style={css(`position: absolute; top: ${(i + 1) * HOUR_PX - 6}px; left: 0; right: 8px; text-align: right; ${MONO}; font-size: 10px; color: ${FAINT}`)}>
                  {i + 1}
                </span>
              ))}
            </div>
            {days.map((ymd) => {
              const base = midnight(ymd);
              const items: Item[] = [
                ...events.filter((one) => !one.allDay && one.start < base + DAY && one.end > base).map((one) => ({ key: one.id, start: Math.max(one.start, base), end: Math.min(one.end, base + DAY), event: one })),
                ...scheduled.filter((one) => one.start.startsWith(ymd)).map((one) => ({ key: one.id, start: startMs(one.start), end: startMs(one.start) + minutesOf(one) * MIN, task: one })),
              ];
              const isToday = ymd === today;
              const past = base + DAY <= now;
              return (
                <div key={ymd} data-day={ymd} {...dayDrop(ymd)} style={css(`position: relative; border-left: 1px solid oklch(1 0 0 / 6%); background: ${past ? "oklch(0 0 0 / 12%)" : "transparent"}`)}>
                  {Array.from({ length: 24 }, (_, i) => (
                    <span key={i} style={css(`position: absolute; left: 0; right: 0; top: ${i * HOUR_PX}px; height: ${HOUR_PX}px; border-top: 1px solid oklch(1 0 0 / ${i ? 5 : 0}%); ${i * 60 < WORK_START || i * 60 >= WORK_END ? "background: oklch(0 0 0 / 10%)" : ""}`)}></span>
                  ))}
                  {layout(items).map((one) => {
                    const top = ((one.start - base) / MIN / 60) * HOUR_PX;
                    const height = Math.max(18, ((one.end - one.start) / MIN / 60) * HOUR_PX - 2);
                    const left = `calc(${(one.col / one.cols) * 100}% + 3px)`;
                    const width = `calc(${100 / one.cols}% - 6px)`;
                    if (one.event) {
                      const ev = one.event;
                      return (
                        <button
                          key={one.key}
                          className="b-btn"
                          onClick={() => ev.url && window.open(ev.url, "_blank", "noopener,noreferrer")}
                          title={`${ev.title}\n${clock(ev.start)} – ${clock(ev.end)}${ev.location ? "\n" + ev.location : ""}\n${ev.calendar}`}
                          style={css(
                            `position: absolute; top: ${top}px; left: ${left}; width: ${width}; height: ${height}px; box-sizing: border-box; display: flex; flex-direction: column; gap: 1px; padding: ${height < 30 ? "2px 7px" : "5px 7px"}; border: 1px solid oklch(1 0 0 / 7%); border-left: 3px solid ${ev.color}; border-radius: 6px; background: color-mix(in oklch, ${ev.color} 9%, oklch(0.19 0.008 268)); font: inherit; text-align: left; color: ${TEXT}; overflow: hidden; cursor: pointer; opacity: ${ev.end < now ? 0.6 : 1}; pointer-events: ${drag ? "none" : "auto"}`,
                          )}
                        >
                          <span style={css(`display: flex; justify-content: space-between; gap: 6px; font-size: 11.5px; line-height: 1.3; white-space: nowrap`)}>
                            <span style={css("overflow: hidden; text-overflow: ellipsis")}>{ev.title}</span>
                            {height < 44 && <span style={css(`flex: none; ${MONO}; font-size: 10px; color: ${FAINT}`)}>{clock(ev.start)}</span>}
                          </span>
                          {height >= 44 && (
                            <span style={css(`${MONO}; font-size: 10px; color: ${FAINT}`)}>
                              {clock(ev.start)} – {clock(ev.end)}
                            </span>
                          )}
                        </button>
                      );
                    }
                    const task = one.task!;
                    const done = task.status === "feito";
                    const agent = agentOf(task);
                    const accent = agent ? colorOf(agent) : task.area ? areaColorOf(task.area) : GOLD;
                    return (
                      <div
                        key={one.key}
                        {...dragTask(task, () => 0)}
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", task.title);
                          const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                          setDrag({ id: task.id, grab: snap(((event.clientY - rect.top) / HOUR_PX) * 60) });
                        }}
                        onClick={(event) => !(event.target as HTMLElement).closest("button, [data-grip]") && onSelect(task.id)}
                        title={`${task.title}\n${clock(one.start)} – ${clock(one.end)} · tarefa`}
                        style={css(
                          `position: absolute; top: ${top}px; left: ${left}; width: ${width}; height: ${height}px; box-sizing: border-box; display: flex; flex-direction: column; gap: 2px; padding: ${height < 30 ? "2px 7px" : "5px 7px"}; border: 1px solid color-mix(in oklch, ${accent} 30%, oklch(1 0 0 / 8%)); border-left: 3px solid ${accent}; border-radius: 6px; background: ${HATCH}, oklch(0.2 0.009 268); color: ${TEXT}; overflow: hidden; cursor: grab; z-index: 2; opacity: ${drag?.id === task.id ? 0.35 : done ? 0.6 : 1}; pointer-events: ${drag && drag.id !== task.id ? "none" : "auto"}`,
                        )}
                      >
                        <span style={css("display: flex; align-items: center; gap: 6px; font-size: 11.5px; line-height: 1.3; white-space: nowrap")}>
                          <button
                            className="b-btn"
                            aria-label={done ? "Reabrir" : "Marcar como feita"}
                            title={isBusy(task) ? "O agente está trabalhando" : done ? "Reabrir" : "Marcar como feita"}
                            disabled={isBusy(task)}
                            onClick={() => onMove(task.id, done ? "a-fazer" : "feito")}
                            style={css(`flex: none; display: grid; place-items: center; width: 13px; height: 13px; padding: 0; border-radius: 99px; border: 1.5px solid ${done ? GREEN : "oklch(1 0 0 / 40%)"}; background: ${done ? GREEN : "transparent"}; color: oklch(0.2 0.03 155); cursor: pointer`)}
                          >
                            {done && (
                              <Svg size={8} weight={3.5}>
                                <path d="M5 12l5 5 9-10"></path>
                              </Svg>
                            )}
                          </button>
                          <span style={css(`overflow: hidden; text-overflow: ellipsis; ${done ? "text-decoration: line-through" : ""}`)}>{task.title}</span>
                        </span>
                        {height >= 44 && (
                          <span style={css(`${MONO}; font-size: 10px; color: ${FAINT}`)}>
                            {clock(one.start)} – {clock(one.end)}
                          </span>
                        )}
                        {height >= 64 && <span style={css(`font-size: 10.5px; color: ${MUTED}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis`)}>Tarefa · {agent ? agent.name : task.area ? cap(task.area) : "Você"}</span>}
                        <span
                          data-grip
                          onPointerDown={(event) => startResize(task, event)}
                          title="Arraste para mudar a duração"
                          style={css("position: absolute; left: 0; right: 0; bottom: 0; height: 7px; cursor: ns-resize")}
                        ></span>
                      </div>
                    );
                  })}
                  {drag && hint?.day === ymd && (
                    <div
                      style={css(
                        `position: absolute; top: ${(hint.minute / 60) * HOUR_PX}px; left: 3px; right: 3px; height: ${(hint.minutes / 60) * HOUR_PX - 2}px; box-sizing: border-box; border-radius: 6px; border: 1.5px dashed ${GOLD}; background: color-mix(in oklch, ${GOLD} 10%, transparent); ${MONO}; font-size: 10.5px; padding: 3px 6px; color: ${GOLD}; pointer-events: none; z-index: 3`,
                      )}
                    >
                      {pad(Math.floor(hint.minute / 60))}:{pad(hint.minute % 60)}
                    </div>
                  )}
                  {isToday && (
                    <div style={css(`position: absolute; left: -1px; right: 0; top: ${((now - base) / MIN / 60) * HOUR_PX}px; height: 0; border-top: 1.5px solid ${NOW_COLOR}; z-index: 4; pointer-events: none`)}>
                      <span style={css(`position: absolute; left: -4px; top: -4.5px; width: 7px; height: 7px; border-radius: 99px; background: ${NOW_COLOR}`)}></span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

const ICON_BTN = `display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: ${MUTED}; cursor: pointer`;
const chip = (on: boolean, tone?: string) =>
  `display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 8px; font: inherit; font-size: 10.5px; font-weight: 650; letter-spacing: 0.12em; text-transform: uppercase; cursor: pointer; border: 1px solid ${
    tone ? `color-mix(in oklch, ${tone} 50%, transparent)` : on ? "oklch(1 0 0 / 14%)" : "oklch(1 0 0 / 7%)"
  }; background: ${tone ? `color-mix(in oklch, ${tone} 10%, transparent)` : on ? "oklch(1 0 0 / 7%)" : "transparent"}; color: ${tone ?? (on ? TEXT : MUTED)}`;
