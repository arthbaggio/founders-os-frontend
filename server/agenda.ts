// A agenda, lida da API do Google Agenda com login OAuth. O app lê as agendas e escreve
// só os eventos das tarefas encaixadas no calendário do quadro (marcados com fosTask).
// A agenda continua privada: o app entra uma vez com a conta Google (fluxo de "app para
// computador", com PKCE e retorno em localhost) e guarda o refresh token em
// config/agenda.json, fora do git. Nada sai deste computador além das chamadas ao Google.
//
// O cliente OAuth (ID e chave secreta) é da própria pessoa, criado no Google Cloud.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type AgendaEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location: string;
  // O link da chamada (Meet, Zoom, Teams), quando houver.
  join: string;
  // O evento aberto no Google Agenda.
  url: string;
  calendar: string;
  color: string;
  // O ID da tarefa, quando o evento foi criado pelo calendário do quadro.
  task?: string;
};

// setup: falta o cliente OAuth · login: falta entrar (ou o acesso foi revogado) · ready: lendo
export type AgendaState = "setup" | "login" | "ready";
export type AgendaCalendar = { id: string; name: string; color: string; on: boolean; primary: boolean };

type Saved = {
  google?: { clientId: string; clientSecret: string; refreshToken?: string; email?: string; scope?: string };
  // Agendas ligadas ou desligadas no widget; sem escolha, vale o que está marcado no Google.
  choice?: Record<string, boolean>;
};
type GCalendar = { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; selected?: boolean; hidden?: boolean };
type GEvent = {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  description?: string;
  htmlLink?: string;
  hangoutLink?: string;
  eventType?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  extendedProperties?: { private?: Record<string, string> };
};

// Ler as agendas e criar/editar eventos (os das tarefas).
const SCOPE = "https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events";
const WRITE = /auth\/calendar(\.events)?(\s|$)/;
const API = "https://www.googleapis.com/calendar/v3";
const CALL = /https:\/\/(?:meet\.google\.com\/[a-z0-9-]+|[\w.-]*zoom\.us\/j\/[^\s"<>]+|teams\.microsoft\.com\/l\/meetup-join\/[^\s"<>]+|meet\.jit\.si\/[^\s"<>]+|whereby\.com\/[^\s"<>]+)/i;
const LIST_FRESH = 10 * 60 * 1000;
const EVENTS_FRESH = 60 * 1000;

const b64url = (buf: Buffer) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const cut = (text: string, size = 160) => (text.length > size ? text.slice(0, size - 1) + "…" : text);
// "2026-11-28" vira a meia-noite local desse dia.
const day = (text: string) => {
  const [y, m, d] = text.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
};

class Revoked extends Error {}
// O evento não existe mais no Google (apagado por lá).
class Gone extends Error {}

export function agendaStore(appRoot: string) {
  const file = join(appRoot, "config", "agenda.json");
  let access: { token: string; until: number } | null = null;
  let list: { at: number; items: GCalendar[] } | null = null;
  const cache = new Map<string, { at: number; out: { events: AgendaEvent[]; errors: string[] } }>();
  // Os logins em andamento: state → verificador PKCE e endereço de retorno.
  const pending = new Map<string, { verifier: string; redirect: string; at: number }>();
  let revoked = false;

  const read = (): Saved => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) ?? {};
    } catch {
      return {};
    }
  };
  const write = (saved: Saved) => {
    mkdirSync(dirname(file), { recursive: true });
    const { google, choice } = saved;
    writeFileSync(file, JSON.stringify({ _nota: "Acesso ao Google Agenda (leitura e eventos das tarefas). Fica só neste computador: não versionar.", google, choice }, null, 2) + "\n");
  };
  const reset = () => {
    access = null;
    list = null;
    cache.clear();
  };

  const state = (): AgendaState => {
    const google = read().google;
    if (!google?.clientId || !google.clientSecret) return "setup";
    if (!google.refreshToken || revoked) return "login";
    return "ready";
  };

  const token = async (): Promise<string> => {
    if (access && Date.now() < access.until - 60000) return access.token;
    const google = read().google;
    if (!google?.refreshToken) throw new Revoked("Sem login");
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: google.clientId, client_secret: google.clientSecret, refresh_token: google.refreshToken, grant_type: "refresh_token" }),
      signal: AbortSignal.timeout(15000),
    });
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !data.access_token) {
      if (data.error === "invalid_grant" || data.error === "invalid_client" || data.error === "unauthorized_client") {
        revoked = true;
        throw new Revoked("O acesso ao Google expirou: entre de novo");
      }
      throw new Error(data.error ? `Google: ${data.error}` : `Google respondeu ${res.status}`);
    }
    access = { token: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000 };
    return access.token;
  };

  const api = async <T>(path: string, params: Record<string, string> = {}, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const url = API + path + (Object.keys(params).length ? "?" + new URLSearchParams(params) : "");
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(url, {
        method: init.method ?? "GET",
        headers: { Authorization: "Bearer " + (await token()), ...(init.body ? { "Content-Type": "application/json" } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 401 && attempt === 0) {
        access = null;
        continue;
      }
      if (res.status === 204) return {} as T;
      if ((res.status === 404 || res.status === 410) && init.method && init.method !== "GET") throw new Gone();
      const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
      if (!res.ok) {
        const message = data.error?.message ?? `Google respondeu ${res.status}`;
        if (/has not been used|is disabled/i.test(message)) throw new Error("Ative a Google Calendar API no projeto do Google Cloud");
        throw new Error(cut(message, 120));
      }
      return data;
    }
    throw new Error("Google recusou o acesso");
  };

  const calendars = async (force = false): Promise<GCalendar[]> => {
    if (list && !force && Date.now() - list.at < LIST_FRESH) return list.items;
    const data = await api<{ items?: GCalendar[] }>("/users/me/calendarList", { minAccessRole: "reader", maxResults: "250" });
    const items = (data.items ?? []).filter((one) => !one.hidden);
    list = { at: Date.now(), items };
    const primary = items.find((one) => one.primary);
    const saved = read();
    if (primary && saved.google && saved.google.email !== primary.id) {
      saved.google.email = primary.id;
      write(saved);
    }
    return items;
  };

  const shown = (items: GCalendar[]): AgendaCalendar[] => {
    const choice = read().choice ?? {};
    return items
      .map((one) => ({
        id: one.id,
        name: one.summaryOverride || one.summary || one.id,
        color: one.backgroundColor || "oklch(0.8 0.12 215)",
        on: choice[one.id] ?? (one.primary === true || one.selected === true),
        primary: one.primary === true,
      }))
      .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
  };

  const convert = (event: GEvent, cal: AgendaCalendar): AgendaEvent | null => {
    if (event.status === "cancelled") return null;
    // Local de trabalho ("Em casa", "No escritório") não é compromisso.
    if (event.eventType === "workingLocation") return null;
    if (event.attendees?.some((one) => one.self && one.responseStatus === "declined")) return null;
    const allDay = !event.start?.dateTime;
    const start = allDay ? day(event.start?.date ?? "") : Date.parse(event.start!.dateTime!);
    let end = allDay ? day(event.end?.date ?? event.start?.date ?? "") : Date.parse(event.end?.dateTime ?? event.start!.dateTime!);
    if (!Number.isFinite(start)) return null;
    if (!Number.isFinite(end) || end < start) end = start;
    const location = (event.location ?? "").trim();
    const video = event.conferenceData?.entryPoints?.find((one) => one.entryPointType === "video")?.uri;
    const join = event.hangoutLink || video || (location.match(CALL) ?? (event.description ?? "").match(CALL))?.[0] || "";
    return {
      id: `${cal.id}|${event.id}`,
      title: (event.summary ?? "").trim() || "(sem título)",
      start,
      end,
      allDay,
      location: CALL.test(location) ? "" : location,
      join,
      url: event.htmlLink ?? "",
      calendar: cal.name,
      color: cal.color,
      ...(event.extendedProperties?.private?.fosTask ? { task: event.extendedProperties.private.fosTask } : {}),
    };
  };

  // O evento de uma tarefa: título, horário local e a marca fosTask (para não aparecer duplicado).
  const taskBody = (task: { id: string; title: string; start: string; minutes: number; done: boolean }) => {
    const [date, time] = task.start.split(" ");
    const [y, m, d] = date.split("-").map(Number);
    const [h, min] = time.split(":").map(Number);
    const begin = new Date(y, m - 1, d, h, min);
    const finish = new Date(begin.getTime() + task.minutes * 60000);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const local = (when: Date) => `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}T${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}:00`;
    return {
      summary: (task.done ? "✓ " : "") + task.title,
      description: "Tarefa do Founders OS (" + task.id + "). Mude o horário pelo quadro de Tarefas.",
      start: { dateTime: local(begin), timeZone: zone },
      end: { dateTime: local(finish), timeZone: zone },
      transparency: "opaque",
      extendedProperties: { private: { fosTask: task.id } },
    };
  };

  return {
    state,
    // A permissão de criar eventos: o login antigo (só leitura) precisa entrar de novo.
    canWrite: () => state() === "ready" && WRITE.test(read().google?.scope ?? ""),

    // Cria ou atualiza o evento de uma tarefa na agenda principal. Devolve o ID do evento.
    async saveTaskEvent(task: { id: string; title: string; start: string; minutes: number; done: boolean }, eventId?: string): Promise<string> {
      const body = taskBody(task);
      cache.clear();
      if (eventId) {
        try {
          const out = await api<{ id: string }>(`/calendars/primary/events/${encodeURIComponent(eventId)}`, {}, { method: "PATCH", body });
          return out.id;
        } catch (error) {
          if (!(error instanceof Gone)) throw error;
        }
      }
      const out = await api<{ id: string }>("/calendars/primary/events", {}, { method: "POST", body });
      return out.id;
    },
    async deleteTaskEvent(eventId: string) {
      cache.clear();
      try {
        await api(`/calendars/primary/events/${encodeURIComponent(eventId)}`, {}, { method: "DELETE" });
      } catch (error) {
        if (!(error instanceof Gone)) throw error;
      }
    },

    // Os eventos de [from, to) de todas as agendas ligadas.
    async events(from: number, to: number, force = false) {
      const now = state();
      let email = read().google?.email ?? "";
      const empty = { events: [] as AgendaEvent[], calendars: [] as AgendaCalendar[] };
      if (now !== "ready") return { state: now, email, errors: [] as string[], ...empty };
      try {
        const all = shown(await calendars(force));
        email = read().google?.email ?? email;
        const on = all.filter((one) => one.on);
        const key = `${from}|${to}|${on.map((one) => one.id).join(",")}`;
        const hit = cache.get(key);
        if (hit && !force && Date.now() - hit.at < EVENTS_FRESH) return { state: now, email, ...hit.out, calendars: all };
        const errors: string[] = [];
        const events: AgendaEvent[] = [];
        await Promise.all(
          on.map(async (cal) => {
            try {
              const data = await api<{ items?: GEvent[] }>(`/calendars/${encodeURIComponent(cal.id)}/events`, {
                timeMin: new Date(from).toISOString(),
                timeMax: new Date(to).toISOString(),
                singleEvents: "true",
                orderBy: "startTime",
                maxResults: "250",
              });
              for (const item of data.items ?? []) {
                const one = convert(item, cal);
                if (one && one.start < to && (one.end > from || one.start >= from)) events.push(one);
              }
            } catch (error) {
              if (error instanceof Revoked) throw error;
              errors.push(`${cal.name}: ${error instanceof Error ? error.message : String(error)}`);
            }
          }),
        );
        events.sort((a, b) => a.start - b.start || b.end - a.end || a.title.localeCompare(b.title));
        const out = { events, errors };
        cache.set(key, { at: Date.now(), out });
        if (cache.size > 20) cache.delete(cache.keys().next().value!);
        return { state: now, email, ...out, calendars: all };
      } catch (error) {
        if (error instanceof Revoked) return { state: "login" as AgendaState, email, errors: [error.message], ...empty };
        return { state: now, email, errors: [error instanceof Error && error.name !== "TimeoutError" ? error.message : "O Google não respondeu"], ...empty };
      }
    },

    // Começa o login: grava o cliente (se veio) e devolve o endereço de consentimento do Google.
    start(input: { clientId?: unknown; clientSecret?: unknown }, origin: string) {
      const saved = read();
      const clientId = String(input.clientId ?? "").trim();
      const clientSecret = String(input.clientSecret ?? "").trim();
      if (clientId || clientSecret) {
        if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) return { ok: false, error: "O ID do cliente termina em .apps.googleusercontent.com" };
        if (clientSecret.length < 10) return { ok: false, error: "Cole a chave secreta do cliente" };
        saved.google = { clientId, clientSecret };
        write(saved);
        reset();
      }
      if (!saved.google?.clientId) return { ok: false, error: "Falta o cliente OAuth" };
      const verifier = b64url(randomBytes(48));
      const id = b64url(randomBytes(24));
      const redirect = origin + "/api/agenda/oauth";
      for (const [key, one] of pending) if (Date.now() - one.at > 15 * 60000) pending.delete(key);
      pending.set(id, { verifier, redirect, at: Date.now() });
      const url =
        "https://accounts.google.com/o/oauth2/v2/auth?" +
        new URLSearchParams({
          client_id: saved.google.clientId,
          redirect_uri: redirect,
          response_type: "code",
          scope: SCOPE,
          access_type: "offline",
          prompt: "consent",
          state: id,
          code_challenge: b64url(createHash("sha256").update(verifier).digest()),
          code_challenge_method: "S256",
        });
      return { ok: true, url };
    },

    // A volta do Google: troca o código pelo refresh token.
    async finish(params: URLSearchParams): Promise<{ ok: boolean; message: string }> {
      const id = params.get("state") ?? "";
      const one = pending.get(id);
      if (!one) return { ok: false, message: "Este login expirou ou já foi usado. Volte ao Founders OS e clique em Entrar com Google de novo." };
      pending.delete(id);
      const denied = params.get("error");
      if (denied) return { ok: false, message: denied === "access_denied" ? "O acesso não foi autorizado." : `O Google recusou: ${denied}` };
      const saved = read();
      if (!saved.google) return { ok: false, message: "Falta o cliente OAuth." };
      try {
        const res = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code: params.get("code") ?? "",
            client_id: saved.google.clientId,
            client_secret: saved.google.clientSecret,
            redirect_uri: one.redirect,
            grant_type: "authorization_code",
            code_verifier: one.verifier,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const data = (await res.json().catch(() => ({}))) as { refresh_token?: string; access_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
        if (!res.ok || !data.access_token) return { ok: false, message: `O Google recusou o login${data.error_description ? `: ${data.error_description}` : data.error ? ` (${data.error})` : ""}.` };
        if (!String(data.scope ?? "").includes("calendar")) return { ok: false, message: "A permissão de ver a agenda ficou desmarcada. Tente de novo e deixe essa caixa marcada." };
        if (!data.refresh_token) return { ok: false, message: "O Google não devolveu o acesso permanente. Tente de novo." };
        saved.google.refreshToken = data.refresh_token;
        saved.google.scope = String(data.scope ?? "");
        write(saved);
        reset();
        revoked = false;
        access = { token: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000 };
        await calendars(true).catch(() => null);
        return { ok: true, message: "Agenda conectada. Voltando ao Founders OS…" };
      } catch {
        return { ok: false, message: "Não deu para falar com o Google. Tente de novo." };
      }
    },

    toggle(id: string, on: boolean) {
      const saved = read();
      saved.choice = { ...saved.choice, [id]: !!on };
      write(saved);
      cache.clear();
      return true;
    },

    // Sai da conta: revoga no Google e apaga o token. Com forget, apaga também o cliente OAuth.
    disconnect(forget = false) {
      const saved = read();
      const refresh = saved.google?.refreshToken;
      if (refresh) fetch("https://oauth2.googleapis.com/revoke?" + new URLSearchParams({ token: refresh }), { method: "POST" }).catch(() => null);
      if (saved.google) {
        delete saved.google.refreshToken;
        delete saved.google.email;
        delete saved.google.scope;
      }
      if (forget) delete saved.google;
      delete saved.choice;
      write(saved);
      reset();
      revoked = false;
      return true;
    },
  };
}

// A página que a aba do Google mostra ao voltar.
export const oauthPage = (ok: boolean, message: string) => `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Founders OS · Agenda</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:oklch(0.135 0.008 268);color:oklch(0.94 0.006 85);font:14px/1.5 Geist,system-ui,sans-serif}
main{max-width:380px;padding:24px;text-align:center}b{display:block;margin-bottom:6px;font-size:15px;color:${ok ? "oklch(0.8 0.14 155)" : "oklch(0.76 0.13 25)"}}p{margin:0;color:oklch(0.74 0.012 268)}</style></head>
<body><main><b>${ok ? "Pronto" : "Não deu certo"}</b><p>${message.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[c]!)}</p></main>
<script>${ok ? "setTimeout(function(){if(window.opener&&!window.opener.closed){try{window.opener.postMessage('agenda:conectada',location.origin)}catch(e){}window.close()}else{location.replace('/')}},1200)" : ""}</script></body></html>`;
