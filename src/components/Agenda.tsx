// A agenda de hoje: o widget da esquerda, acima de Skills e rotinas. Mostra o que está
// acontecendo agora, o que vem depois e a linha do dia com os eventos do Google Agenda.
// Os eventos vêm de /api/agenda (o servidor lê a API do Google Agenda, com o login de cada pessoa).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { AgendaCalendar, AgendaEvent, AgendaState } from "../../server/agenda";
import { css } from "../css";
import { Svg } from "./Icons";

const GLASS =
  "border-radius: 14px; border: 1px solid oklch(1 0 0 / 10%); background: oklch(0.185 0.008 268 / 88%); backdrop-filter: blur(22px) saturate(1.3); box-shadow: 0 1px 0 oklch(1 0 0 / 5%) inset, 0 16px 40px oklch(0 0 0 / 40%)";
const MONO = "font-family: 'Geist Mono', ui-monospace, monospace";
const MUTED = "oklch(0.74 0.012 268)";
const FAINT = "oklch(0.58 0.012 268)";
// A cor do "agora": a linha do horário e o rótulo dela.
const NOW = "oklch(0.8 0.14 62)";
const HOUR = 3600000;
const REFRESH = 5 * 60 * 1000;
const GOOGLE_DAY = "https://calendar.google.com/calendar/r/day";
const GOOGLE_NEW = "https://calendar.google.com/calendar/r/eventedit";

type Data = { state: AgendaState; email: string; events: AgendaEvent[]; errors: string[]; calendars: AgendaCalendar[] };

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (ms: number) => {
  const d = new Date(ms);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
};
const dayStart = (ms: number) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const DAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const dateLabel = (ms: number) => {
  const d = new Date(ms);
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
// "em 25 min", "em 2h", "em 1h 30"
const inTime = (ms: number) => {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `em ${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `em ${h}h ${pad(rest)}` : `em ${h}h`;
};
const length = (ms: number) => {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h}h ${pad(min % 60)}` : `${h}h`;
};
const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

// Eventos que se cruzam dividem a largura em colunas, como no Google Agenda.
type Placed = { event: AgendaEvent; col: number; cols: number };
export function place(events: AgendaEvent[]): Placed[] {
  const out: Placed[] = [];
  let group: Placed[] = [];
  let ends: number[] = [];
  let groupEnd = -Infinity;
  const flush = () => {
    const cols = ends.length || 1;
    for (const one of group) one.cols = cols;
    out.push(...group);
    group = [];
    ends = [];
  };
  for (const event of events) {
    // Um evento curto ocupa no mínimo 20 minutos na tela: conta assim para não se sobrepor.
    const end = Math.max(event.end, event.start + 20 * 60000);
    if (event.start >= groupEnd) {
      flush();
      groupEnd = -Infinity;
    }
    let col = ends.findIndex((at) => at <= event.start);
    if (col < 0) col = ends.push(end) - 1;
    else ends[col] = end;
    group.push({ event, col, cols: 1 });
    groupEnd = Math.max(groupEnd, end);
  }
  flush();
  return out;
}

const Btn = ({ label, onClick, children, style = "" }: { label: string; onClick: () => void; children: React.ReactNode; style?: string }) => (
  <button
    className="b-btn b-ghost"
    aria-label={label}
    title={label}
    onClick={onClick}
    style={css(`flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: ${MUTED}; cursor: pointer; ${style}`)}
  >
    {children}
  </button>
);

type Props = { now: number; compact: boolean };

export function AgendaWidget({ now: tick, compact }: Props) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pick, setPick] = useState<{ event: AgendaEvent; top: number } | null>(null);
  const [setup, setSetup] = useState(false);
  // O relógio do widget anda de minuto em minuto, além do tique de 30s do mapa.
  const [now, setNow] = useState(Date.now());
  useEffect(() => setNow(Date.now()), [tick]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  const today = dayStart(now);
  const load = useCallback(
    (fresh = false) => {
      setLoading(true);
      fetch(`/api/agenda?from=${today}&to=${today + 24 * HOUR}${fresh ? "&fresh=1" : ""}`, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
        .then((next: Data) => {
          setFailed(false);
          setData(next);
        })
        .catch(() => setFailed(true))
        .finally(() => setLoading(false));
    },
    [today],
  );
  useEffect(() => {
    load();
    const timer = setInterval(() => load(), REFRESH);
    const focus = () => load();
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [load]);

  const events = data?.events ?? [];
  const timed = useMemo(() => events.filter((one) => !one.allDay), [events]);
  const allDay = useMemo(() => events.filter((one) => one.allDay), [events]);
  const current = timed.filter((one) => one.start <= now && one.end > now);
  const next = timed.find((one) => one.start > now);
  const left = timed.filter((one) => one.end > now).length;

  // As horas visíveis: das 8h às 20h, alargadas para caber o primeiro e o último evento.
  const first = timed.length ? Math.floor((Math.max(timed[0].start, today) - today) / HOUR) : 8;
  const last = timed.length ? Math.ceil((Math.min(Math.max(...timed.map((one) => one.end)), today + 24 * HOUR) - today) / HOUR) : 20;
  const from = Math.max(0, Math.min(8, first));
  const to = Math.min(24, Math.max(20, last));
  const hours = to - from;

  // A altura de cada hora acompanha o espaço: preenche quando sobra, rola quando falta.
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const watch = new ResizeObserver(() => setRoom(box.clientHeight));
    watch.observe(box);
    setRoom(box.clientHeight);
    return () => watch.disconnect();
  }, [compact, data?.state]);
  const hourPx = Math.max(40, Math.floor((room - 16) / hours) || 40);
  const y = (ms: number) => ((ms - today) / HOUR - from) * hourPx;
  const nowY = now >= today + from * HOUR && now <= today + to * HOUR ? y(now) : null;

  // Ao abrir (e ao virar o dia), a rolagem leva até perto de agora.
  const scrolled = useRef(0);
  useEffect(() => {
    const box = scroller.current;
    if (!box || !room || scrolled.current === today) return;
    scrolled.current = today;
    const target = nowY ?? (timed.length ? y(timed[0].start) : 0);
    box.scrollTop = Math.max(0, target - box.clientHeight * 0.3);
  });

  // O detalhe fecha com Esc ou com um clique fora dele.
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pick && !setup) return;
    const away = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (pop.current?.contains(target) || target.closest("[data-agenda-keep]")) return;
      setPick(null);
      setSetup(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setPick(null);
      setSetup(false);
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [pick, setup]);

  const section = useRef<HTMLElement>(null);
  const choose = (event: AgendaEvent, target: HTMLElement) => {
    if (pick?.event.id === event.id) return setPick(null);
    const box = section.current!.getBoundingClientRect();
    const at = target.getBoundingClientRect();
    setSetup(false);
    setPick({ event, top: Math.max(0, Math.min(at.top - box.top, box.height - 180)) });
  };

  const configured = data ? data.state === "ready" : true;
  const summary = left ? `${left} ${left === 1 ? "evento restante" : "eventos restantes"} hoje` : "Nada mais hoje";

  return (
    <section
      ref={section}
      aria-label={configured && data ? `Agenda de hoje: ${summary}` : "Agenda de hoje"}
      className="b-side"
      style={css(
        `position: relative; ${compact || !configured ? "flex: none" : "flex: 1 1 0; min-height: 236px"}; display: flex; flex-direction: column; box-sizing: border-box; ${GLASS}; pointer-events: auto`,
      )}
    >
      {/* Cabeçalho */}
      <div style={css("flex: none; display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 6px 0 13px")}>
        <Svg style={{ flex: "none", color: MUTED }}>
          <path d="M8 3v3.5M16 3v3.5M5 5.5h14a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2zM3 10.5h18"></path>
        </Svg>
        <h2 style={css("flex: none; margin: 0; font-size: 13px; font-weight: 600")}>Hoje</h2>
        <span style={css(`min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; color: ${MUTED}`)}>{dateLabel(now)}</span>
        <span style={css("flex: 1")}></span>
        {configured && (
          <button
            className="b-btn b-ghost"
            onClick={() => open(GOOGLE_NEW)}
            title="Novo evento no Google Agenda"
            aria-label="Novo evento no Google Agenda"
            style={css(
              `flex: none; display: flex; align-items: center; gap: 4px; height: 28px; padding: 0 7px; border: 0; border-radius: 8px; background: transparent; color: oklch(0.8 0.012 268); font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer`,
            )}
          >
            <Svg size={13} weight={2}>
              <path d="M12 5v14M5 12h14"></path>
            </Svg>
            <span className="ag-word">Evento</span>
          </button>
        )}
        {configured && (
          <span data-agenda-keep="" style={css("display: contents")}>
            <Btn
              label="Agendas conectadas"
              onClick={() => {
                setPick(null);
                setSetup(!setup);
              }}
              style={setup ? "background: oklch(1 0 0 / 8%); color: oklch(0.97 0.006 85)" : ""}
            >
              <Svg size={14}>
                <path d="M5 12h.01M12 12h.01M19 12h.01" style={{ strokeWidth: 3 }}></path>
              </Svg>
            </Btn>
          </span>
        )}
        <Btn label="Abrir o Google Agenda" onClick={() => open(GOOGLE_DAY)}>
          <Svg size={13} weight={2}>
            <path d="M7 17 17 7M8 7h9v9"></path>
          </Svg>
        </Btn>
      </div>

      {!data && !failed && <div style={css(`padding: 4px 13px 16px; font-size: 12.5px; color: ${FAINT}`)}>Lendo a agenda…</div>}
      {failed && !data && <div style={css(`padding: 4px 13px 16px; font-size: 12.5px; color: ${MUTED}`)}>Não deu para ler a agenda agora.</div>}

      {data && !configured && <Connect state={data.state} error={data.errors[0] ?? ""} reload={load} />}

      {data && configured && (
        <>
          {/* Agora e depois */}
          <div style={css("flex: none; display: flex; flex-direction: column; gap: 6px; margin: 0 6px; padding: 10px 10px 11px; border-radius: 10px; background: oklch(1 0 0 / 4%)")}>
            <Line label="Agora">
              {current.length ? (
                <button className="b-btn" data-agenda-keep="" onClick={(e) => choose(current[0], e.currentTarget)} style={css(PLAIN)}>
                  <Dot color={current[0].color} />
                  <span style={css("min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 600")}>{current[0].title}</span>
                  {!current[0].join && <span style={css(`flex: none; ${MONO}; font-size: 11.5px; color: ${MUTED}`)}>até {clock(current[0].end)}</span>}
                </button>
              ) : (
                <span style={css("font-weight: 600")}>Nada agendado</span>
              )}
              {current[0]?.join && <JoinButton href={current[0].join} />}
            </Line>
            <Line label="Depois">
              {next ? (
                <button className="b-btn" data-agenda-keep="" onClick={(e) => choose(next, e.currentTarget)} style={css(PLAIN)}>
                  <span style={css(`flex: none; ${MONO}; font-size: 12px; color: ${NOW}`)}>{clock(next.start)}</span>
                  <span style={css("min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis")}>{next.title}</span>
                  <span style={css(`flex: none; font-size: 11.5px; color: ${FAINT}`)}>{inTime(next.start - now)}</span>
                </button>
              ) : (
                <span style={css(`color: ${MUTED}`)}>Mais nada hoje</span>
              )}
              {!current.length && next?.join && next.start - now <= 10 * 60000 && <JoinButton href={next.join} />}
            </Line>
          </div>

          {/* Eventos de dia inteiro */}
          {allDay.length > 0 && (
            <div style={css("flex: none; display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 8px 0")}>
              {allDay.map((one) => (
                <button
                  key={one.id}
                  data-agenda-keep=""
                  className="b-btn b-row"
                  onClick={(e) => choose(one, e.currentTarget)}
                  title={one.title}
                  style={{
                    ...css(
                      "display: flex; align-items: center; gap: 6px; max-width: 100%; height: 22px; box-sizing: border-box; padding: 0 8px; border: 0; border-radius: 6px; font: inherit; font-size: 11.5px; font-weight: 500; color: oklch(0.9 0.008 268); cursor: pointer",
                    ),
                    background: `color-mix(in oklch, ${one.color} 16%, transparent)`,
                  }}
                >
                  <Dot color={one.color} />
                  <span style={css("min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis")}>{one.title}</span>
                </button>
              ))}
            </div>
          )}

          {/* A linha do dia */}
          {!compact && (
            <div ref={scroller} className="b-scroll" style={css("flex: 1 1 0; min-height: 0; overflow-y: auto; margin-top: 8px; padding: 0 8px 8px 0; border-top: 1px solid oklch(1 0 0 / 6%)")}>
              <div style={{ position: "relative", height: hours * hourPx + 16, marginTop: 0 }}>
                {Array.from({ length: hours + 1 }, (_, i) => (
                  <div key={i} style={{ position: "absolute", left: 0, right: 0, top: 8 + i * hourPx, height: 0 }}>
                    <span style={{ ...css(`position: absolute; left: 0; width: 38px; transform: translateY(-50%); text-align: right; ${MONO}; font-size: 11px; color: ${FAINT}`) }}>
                      {pad((from + i) % 24)}
                    </span>
                    <span style={css("position: absolute; left: 46px; right: 0; top: 0; height: 1px; background: oklch(1 0 0 / 6%)")}></span>
                  </div>
                ))}

                <div style={{ position: "absolute", left: 47, right: 0, top: 8, bottom: 8 }}>
                  {place(timed).map(({ event, col, cols }) => {
                    const top = Math.max(0, y(event.start));
                    const height = Math.max(20, Math.min(y(event.end), hours * hourPx) - top - 2);
                    const past = event.end <= now;
                    const live = event.start <= now && event.end > now;
                    const tall = height >= 36;
                    const chosen = pick?.event.id === event.id;
                    const box: CSSProperties = {
                      position: "absolute",
                      top,
                      height,
                      left: `calc(${(col / cols) * 100}% + 2px)`,
                      width: `calc(${100 / cols}% - 4px)`,
                      background: `color-mix(in oklch, ${event.color} ${live || chosen ? 26 : 15}%, oklch(0.2 0.008 268))`,
                      borderLeft: `3px solid ${event.color}`,
                      opacity: past ? 0.5 : 1,
                      boxShadow: chosen ? `0 0 0 1px color-mix(in oklch, ${event.color} 70%, transparent)` : "none",
                    };
                    return (
                      <button
                        key={event.id}
                        data-agenda-keep=""
                        className="b-btn"
                        onClick={(e) => choose(event, e.currentTarget)}
                        title={`${clock(event.start)}–${clock(event.end)} ${event.title}`}
                        style={{
                          ...css(
                            "display: flex; flex-direction: column; justify-content: flex-start; gap: 1px; box-sizing: border-box; overflow: hidden; padding: 3px 6px; border: 0; border-radius: 6px; text-align: left; font: inherit; color: oklch(0.95 0.006 85); cursor: pointer",
                          ),
                          ...box,
                          padding: tall ? "4px 7px" : "0 7px",
                          justifyContent: tall ? "flex-start" : "center",
                        }}
                      >
                        {tall ? (
                          <>
                            <span style={css("overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; font-weight: 600; line-height: 16px")}>{event.title}</span>
                            <span style={css(`overflow: hidden; white-space: nowrap; text-overflow: ellipsis; ${MONO}; font-size: 11px; line-height: 14px; color: oklch(0.8 0.01 268)`)}>
                              {clock(event.start)}–{clock(event.end)}
                            </span>
                          </>
                        ) : (
                          <span style={css("display: flex; gap: 6px; min-width: 0; overflow: hidden; white-space: nowrap; font-size: 11.5px; line-height: 14px")}>
                            <span style={css(`flex: none; ${MONO}; color: oklch(0.8 0.01 268)`)}>{clock(event.start)}</span>
                            <span style={css("min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600")}>{event.title}</span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {nowY !== null && (
                  <div aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, top: 8 + nowY, height: 0, zIndex: 2, pointerEvents: "none" }}>
                    <span
                      style={css(
                        `position: absolute; left: 0; width: 38px; transform: translateY(-50%); text-align: right; ${MONO}; font-size: 11px; font-weight: 600; color: ${NOW}; background: oklch(0.185 0.008 268); line-height: 14px`,
                      )}
                    >
                      {clock(now)}
                    </span>
                    <span style={css(`position: absolute; left: 43px; top: -3.5px; width: 7px; height: 7px; border-radius: 99px; background: ${NOW}`)}></span>
                    <span style={css(`position: absolute; left: 46px; right: 0; top: -0.5px; height: 1.5px; background: ${NOW}`)}></span>
                  </div>
                )}
              </div>
            </div>
          )}

          {data.errors.length > 0 && (
            <div
              title={data.errors.join("\n")}
              style={css(`flex: none; padding: 6px 13px 8px; font-size: 11.5px; color: oklch(0.76 0.13 25); overflow: hidden; white-space: nowrap; text-overflow: ellipsis`)}
            >
              {data.errors[0]}
            </div>
          )}
          {compact && <div style={css("height: 8px")}></div>}
        </>
      )}

      {/* O detalhe de um evento, ao lado do widget */}
      {pick && (
        <div ref={pop} role="dialog" aria-label={pick.event.title} style={{ ...css(POP), top: pick.top }}>
          <Detail event={pick.event} now={now} />
        </div>
      )}

      {/* As agendas conectadas */}
      {setup && data && (
        <div ref={pop} role="dialog" aria-label="Agendas conectadas" style={{ ...css(POP), top: 0 }}>
          <Calendars data={data} loading={loading} refresh={() => load(true)} reload={load} />
        </div>
      )}
    </section>
  );
}

const PLAIN =
  "display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1; padding: 0; border: 0; background: transparent; font: inherit; font-size: 12.5px; color: oklch(0.94 0.006 85); text-align: left; cursor: pointer";
const POP =
  "position: absolute; left: calc(100% + 10px); z-index: 40; width: 280px; box-sizing: border-box; padding: 14px; border-radius: 12px; border: 1px solid oklch(1 0 0 / 11%); background: oklch(0.2 0.008 268 / 97%); backdrop-filter: blur(22px) saturate(1.3); box-shadow: 0 18px 48px oklch(0 0 0 / 55%); animation: b-pop 0.16s ease-out; font-size: 12.5px";

const Dot = ({ color }: { color: string }) => <span style={{ flex: "none", width: 7, height: 7, borderRadius: 99, background: color }}></span>;

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div style={css("display: flex; align-items: center; gap: 8px; min-height: 22px; font-size: 12.5px")}>
    <span style={css(`flex: none; width: 44px; font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: ${FAINT}`)}>{label}</span>
    {children}
  </div>
);

const JoinButton = ({ href }: { href: string }) => (
  <button
    className="b-btn b-solid"
    onClick={() => open(href)}
    style={css(
      "flex: none; height: 22px; padding: 0 8px; border: 1px solid oklch(1 0 0 / 9%); border-radius: 6px; background: oklch(1 0 0 / 6%); color: oklch(0.94 0.006 85); font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer",
    )}
  >
    Entrar
  </button>
);

function Detail({ event, now }: { event: AgendaEvent; now: number }) {
  const when = event.allDay ? "Dia inteiro" : `${clock(event.start)} – ${clock(event.end)} · ${length(event.end - event.start)}`;
  const state = event.allDay ? "" : event.end <= now ? "Já passou" : event.start <= now ? "Acontecendo agora" : inTime(event.start - now);
  return (
    <div style={css("display: flex; flex-direction: column; gap: 10px")}>
      <div style={css("display: flex; gap: 9px")}>
        <span style={{ flex: "none", width: 3, borderRadius: 2, background: event.color }}></span>
        <div style={css("display: flex; flex-direction: column; gap: 3px; min-width: 0")}>
          <strong style={css("font-size: 13.5px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere")}>{event.title}</strong>
          <span style={css(`${MONO}; font-size: 11.5px; color: ${MUTED}`)}>{when}</span>
          {state && <span style={css(`font-size: 11.5px; color: ${event.start <= now && event.end > now ? NOW : FAINT}`)}>{state}</span>}
        </div>
      </div>
      {event.location && (
        <div style={css(`display: flex; gap: 7px; color: ${MUTED}; font-size: 12px; line-height: 1.4`)}>
          <Svg size={13} style={{ flex: "none", marginTop: 1 }}>
            <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"></path>
          </Svg>
          <span style={css("overflow-wrap: anywhere")}>{event.location}</span>
        </div>
      )}
      <div style={css(`display: flex; align-items: center; gap: 7px; color: ${MUTED}; font-size: 12px`)}>
        <Dot color={event.color} />
        <span style={css("min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis")}>{event.calendar}</span>
      </div>
      <div style={css("display: flex; gap: 6px; margin-top: 2px")}>
        {event.join && (
          <button
            className="b-btn b-main"
            onClick={() => open(event.join)}
            style={css(
              "flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; height: 30px; padding: 0 10px; border: 0; border-radius: 8px; background: oklch(0.94 0.006 85); color: oklch(0.18 0.008 268); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; white-space: nowrap",
            )}
          >
            <Svg size={14} weight={2}>
              <path d="M15 10l5-3v10l-5-3M4 7h11v10H4z"></path>
            </Svg>
            Entrar
          </button>
        )}
        <button
          className="b-btn b-solid"
          onClick={() => open(event.url || GOOGLE_DAY)}
          style={css(
            "flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: 8px; border: 1px solid oklch(1 0 0 / 9%); background: oklch(1 0 0 / 6%); color: oklch(0.94 0.006 85); font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap",
          )}
        >
          Abrir no Google
          <Svg size={12} weight={2}>
            <path d="M7 17 17 7M8 7h9v9"></path>
          </Svg>
        </button>
      </div>
    </div>
  );
}

// O login com o Google: a aba abre já no clique (senão o navegador bloqueia) e recebe o
// endereço de consentimento logo depois. Enquanto ela está aberta, o widget confere a cada 2s.
export function useLogin(reload: (fresh?: boolean) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setInterval>>();
  useEffect(() => {
    const done = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.data !== "agenda:conectada") return;
      clearInterval(timer.current);
      setBusy(false);
      reload(true);
    };
    window.addEventListener("message", done);
    return () => {
      window.removeEventListener("message", done);
      clearInterval(timer.current);
    };
  }, [reload]);
  const login = (client?: { clientId: string; clientSecret: string }) => {
    setError("");
    setBusy(true);
    const tab = window.open("about:blank", "_blank");
    fetch("/api/agenda/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(client ?? {}) })
      .then((res) => res.json())
      .then((out: { ok: boolean; url?: string; error?: string }) => {
        if (!out.ok || !out.url) {
          tab?.close();
          setBusy(false);
          setError(out.error || "Não deu para começar o login");
          return;
        }
        if (tab) tab.location.href = out.url;
        else window.location.href = out.url;
        const started = Date.now();
        clearInterval(timer.current);
        timer.current = setInterval(() => {
          const gone = !tab || tab.closed;
          if (gone || Date.now() - started > 5 * 60000) {
            clearInterval(timer.current);
            setBusy(false);
          }
          reload();
        }, 2000);
      })
      .catch(() => {
        tab?.close();
        setBusy(false);
        setError("Não deu para começar o login");
      });
  };
  return { busy, error, login };
}

const FIELD = "display: flex; align-items: center; height: 32px; box-sizing: border-box; padding: 0 9px; border-radius: 8px; border: 1px solid oklch(1 0 0 / 12%); background: oklch(1 0 0 / 4%)";
const INPUT = "flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: oklch(0.94 0.006 85); font: inherit; font-size: 12px; color-scheme: dark";
const GOOGLE_BTN =
  "display: flex; align-items: center; justify-content: center; gap: 8px; height: 32px; padding: 0 12px; border: 0; border-radius: 8px; background: oklch(0.94 0.006 85); color: oklch(0.18 0.008 268); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer";
const LINK = "color: oklch(0.86 0.01 268); text-decoration: underline; text-decoration-color: oklch(1 0 0 / 30%); text-underline-offset: 2px";

const GoogleMark = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"></path>
    <path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"></path>
    <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8z"></path>
    <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.8 3.6-4.9 6.7-4.9z"></path>
  </svg>
);

// O passo a passo completo, com o que fazer se algo der errado, está no README (Agenda do Google).
const STEPS: [string, string, string, string][] = [
  ["Num projeto do Google Cloud, ative a ", "Google Calendar API", "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com", ""],
  [
    "Configure a ",
    "tela de login do app",
    "https://console.cloud.google.com/auth/overview",
    ": Interno numa conta do Google Workspace; Externo numa conta Gmail, e aí, em Público-alvo, publique o app (em Teste, o login cai a cada 7 dias)",
  ],
  ["Crie um ", "cliente OAuth do tipo App para computador", "https://console.cloud.google.com/auth/clients/create", ""],
];

function Connect({ state, error: problem, reload }: { state: AgendaState; error: string; reload: (fresh?: boolean) => void }) {
  const { busy, error, login } = useLogin(reload);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const forget = () => fetch("/api/agenda/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ forget: true }) }).then(() => reload(true));

  if (state === "login")
    return (
      <div style={css("display: flex; flex-direction: column; gap: 10px; padding: 2px 13px 14px")}>
        <p style={css(`margin: 0; font-size: 12.5px; line-height: 1.5; color: ${MUTED}`)}>
          {problem && problem !== "Sem login" ? problem + ". " : ""}Entre com a sua conta Google para mostrar os eventos de hoje. O app lê a agenda e só cria os eventos das tarefas que você encaixar no calendário. O acesso fica neste computador.
        </p>
        <button className="b-btn b-main" disabled={busy} onClick={() => login()} style={css(GOOGLE_BTN)}>
          <GoogleMark />
          {busy ? "Esperando o Google…" : "Entrar com Google"}
        </button>
        {error && <span style={css("font-size: 11.5px; color: oklch(0.76 0.13 25)")}>{error}</span>}
        <button
          className="b-btn b-ghost"
          onClick={forget}
          style={css(
            `align-self: flex-start; height: 22px; padding: 0 6px; margin-left: -6px; border: 0; border-radius: 6px; background: transparent; color: ${FAINT}; font: inherit; font-size: 11.5px; cursor: pointer`,
          )}
        >
          Trocar o cliente OAuth
        </button>
      </div>
    );

  const ready = /\.apps\.googleusercontent\.com$/.test(clientId.trim()) && clientSecret.trim().length >= 10;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) login({ clientId: clientId.trim(), clientSecret: clientSecret.trim() });
      }}
      style={css("display: flex; flex-direction: column; gap: 10px; padding: 2px 13px 14px")}
    >
      <p style={css(`margin: 0; font-size: 12.5px; line-height: 1.5; color: ${MUTED}`)}>Para o app ler a sua agenda sem deixá-la pública, crie uma vez um acesso no Google Cloud. A chave é sua e fica só neste computador:</p>
      <ol style={css(`margin: 0; padding: 0 0 0 18px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; line-height: 1.45; color: ${MUTED}`)}>
        {STEPS.map(([lead, label, href, tail]) => (
          <li key={href}>
            {lead}
            <a href={href} target="_blank" rel="noopener noreferrer" style={css(LINK)}>
              {label}
            </a>
            {tail}
          </li>
        ))}
        <li>Cole abaixo o ID do cliente e a chave secreta</li>
      </ol>
      <div className="b-field" style={css(FIELD)}>
        <input
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          placeholder="ID do cliente (…apps.googleusercontent.com)"
          aria-label="ID do cliente OAuth"
          spellCheck={false}
          autoComplete="off"
          style={css(INPUT)}
        />
      </div>
      <div className="b-field" style={css(FIELD)}>
        <input
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          type="password"
          placeholder="Chave secreta do cliente"
          aria-label="Chave secreta do cliente OAuth"
          spellCheck={false}
          autoComplete="off"
          style={css(INPUT)}
        />
      </div>
      <button type="submit" className="b-btn b-main" disabled={!ready || busy} style={css(GOOGLE_BTN)}>
        <GoogleMark />
        {busy ? "Esperando o Google…" : "Entrar com Google"}
      </button>
      {error && <span style={css("font-size: 11.5px; color: oklch(0.76 0.13 25)")}>{error}</span>}
    </form>
  );
}

function Calendars({ data, loading, refresh, reload }: { data: Data; loading: boolean; refresh: () => void; reload: (fresh?: boolean) => void }) {
  const [busy, setBusy] = useState("");
  const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const flip = (cal: AgendaCalendar) => {
    setBusy(cal.id);
    post("/api/agenda/toggle", { id: cal.id, on: !cal.on })
      .then(() => reload())
      .finally(() => setBusy(""));
  };
  const logout = () => post("/api/agenda/logout", {}).then(() => reload(true));
  return (
    <div style={css("display: flex; flex-direction: column; gap: 10px")}>
      <div style={css("display: flex; align-items: center; justify-content: space-between; gap: 8px")}>
        <div style={css("display: flex; flex-direction: column; gap: 1px; min-width: 0")}>
          <strong style={css("font-size: 13px; font-weight: 600")}>Agendas</strong>
          {data.email && <span style={css(`overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11.5px; color: ${FAINT}`)}>{data.email}</span>}
        </div>
        {data.state === "ready" && (
          <button
            className="b-btn b-ghost"
            onClick={refresh}
            disabled={loading}
            style={css(`flex: none; height: 24px; padding: 0 7px; border: 0; border-radius: 6px; background: transparent; color: ${MUTED}; font: inherit; font-size: 12px; cursor: pointer`)}
          >
            {loading ? "Atualizando…" : "Atualizar"}
          </button>
        )}
      </div>
      {data.state !== "ready" && <span style={css(`font-size: 12px; color: ${FAINT}`)}>Nenhuma conta conectada ainda.</span>}
      {data.calendars.length > 0 && (
        <div className="b-scroll" style={css("display: flex; flex-direction: column; gap: 2px; max-height: 260px; overflow-y: auto; margin: 0 -6px")}>
          {data.calendars.map((cal) => (
            <button
              key={cal.id}
              className="b-btn b-row"
              role="switch"
              aria-checked={cal.on}
              disabled={busy === cal.id}
              onClick={() => flip(cal)}
              style={css(
                `display: flex; align-items: center; gap: 9px; min-height: 30px; padding: 0 6px; border: 0; border-radius: 7px; background: transparent; color: oklch(0.94 0.006 85); font: inherit; font-size: 12.5px; text-align: left; cursor: pointer`,
              )}
            >
              <span
                style={{
                  flex: "none",
                  display: "grid",
                  placeItems: "center",
                  width: 14,
                  height: 14,
                  boxSizing: "border-box",
                  borderRadius: 4,
                  border: `1.5px solid ${cal.color}`,
                  background: cal.on ? cal.color : "transparent",
                  color: "oklch(0.18 0.008 268)",
                }}
              >
                {cal.on && (
                  <Svg size={10} weight={3}>
                    <path d="M5 12.5l4.5 4.5L19 7.5"></path>
                  </Svg>
                )}
              </span>
              <span style={css(`flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; opacity: ${cal.on ? 1 : 0.6}`)}>{cal.name}</span>
            </button>
          ))}
        </div>
      )}
      {data.state === "ready" && (
        <button
          className="b-btn b-risk"
          onClick={logout}
          style={css(
            `align-self: flex-start; height: 26px; padding: 0 8px; margin-left: -8px; border: 0; border-radius: 6px; background: transparent; color: ${MUTED}; font: inherit; font-size: 12px; cursor: pointer`,
          )}
        >
          Sair da conta Google
        </button>
      )}
    </div>
  );
}
