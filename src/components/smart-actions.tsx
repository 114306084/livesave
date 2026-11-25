import { useState, type FormEvent } from "react";
import { calendarFile, calendarUrl, dateOnly, explicitInstant, field, smartActions, type ActionCard, type CalendarEvent } from "@/contracts/smart-actions";

export function SmartActions({ card, primary = false, openDetails }: {
  card: ActionCard; primary?: boolean; openDetails?: () => void;
}) {
  const [editingCalendar, setEditingCalendar] = useState(false);
  const [confirmed, setConfirmed] = useState<CalendarEvent | null>(null);
  const [showWebsite, setShowWebsite] = useState<string | null>(null);
  const actions = smartActions(card);
  if (!actions.length) return null;
  const shown = primary ? actions.filter(({ kind }) => kind !== "website").slice(0, 2) : actions;

  return (
    <div className="flex flex-wrap items-start gap-2" aria-label="智慧操作">
      {shown.map((action) => {
        const key = action.kind === "calendar" ? "calendar" : action.url;
        if (action.kind !== "calendar") {
          if (action.needsConfirmation && showWebsite !== action.url) {
            return <button key={key} type="button" className="button-secondary break-all" onClick={() => setShowWebsite(action.url)}>{action.label}</button>;
          }
          return <a key={key} className="button-secondary inline-flex items-center break-all" href={action.url}
            target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            {action.needsConfirmation ? `前往 ${new URL(action.url).hostname}（未核實）` : action.label}
          </a>;
        }
        if (primary) return <button key={key} type="button" className="button-secondary" onClick={openDetails}>{action.label}</button>;
        const event = confirmed ?? action.event;
        return (
          <div className="grid w-full gap-2" key={key}>
            {event && !editingCalendar
              ? <CalendarExports event={event} id={card.id} edit={() => setEditingCalendar(true)} />
              : <ConfirmEvent card={card} previous={event} onConfirm={(next) => { setConfirmed(next); setEditingCalendar(false); }} />}
          </div>
        );
      })}
    </div>
  );
}

function CalendarExports({ event, id, edit }: { event: CalendarEvent; id: string; edit: () => void }) {
  const url = calendarUrl(event);
  function download() {
    const file = new Blob([calendarFile(event, id)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "livesave-event.ics";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  return (
    <>
      <p className="text-sm">活動時間：{event.allDay ? `${event.start}（全天）` : event.start.replace("T", " ").replace(/\.\d{3}Z$/, " UTC")}
        {event.end && ` ～ ${event.allDay ? event.end : event.end.replace("T", " ").replace(/\.\d{3}Z$/, " UTC")}`}</p>
      {event.originalDate && <p className="text-sm text-stone-600">截圖原文：{event.originalDate}</p>}
      {event.deadline && <p className="text-sm text-stone-600">報名截止：{event.deadline}</p>}
      <div className="flex flex-wrap gap-2">
        {url && <a className="button-primary inline-flex items-center" href={url} target="_blank" rel="noopener noreferrer">預填 Google Calendar</a>}
        <button type="button" className="button-secondary" onClick={download}>下載 .ics</button>
        <button type="button" className="button-secondary" onClick={edit}>調整行事曆預覽</button>
      </div>
      {!url && <p className="text-sm text-stone-600">Google Calendar 預填需要結束時間。</p>}
    </>
  );
}

function ConfirmEvent({ card, previous, onConfirm }: { card: ActionCard; previous: CalendarEvent | null; onConfirm: (event: CalendarEvent) => void }) {
  const [allDay, setAllDay] = useState(previous?.allDay ?? false);
  const [error, setError] = useState("");
  const originalDate = field(card.fields, "dateText");
  const deadline = field(card.fields, "deadlineText");
  const originalDay = dateOnly(originalDate?.replace(/\//g, "-") ?? null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get("eventName") ?? "").trim();
    const startDate = dateOnly(String(form.get("startDate") ?? ""));
    const endDate = dateOnly(String(form.get("endDate") ?? "")) ?? startDate;
    const startTime = String(form.get("startTime") ?? "");
    const endTime = String(form.get("endTime") ?? "");
    const offset = String(form.get("offset") ?? "").trim();
    const start = allDay ? startDate : explicitInstant(`${startDate}T${startTime}${offset}`);
    const end = allDay ? endDate : endTime ? explicitInstant(`${endDate}T${endTime}${offset}`) : null;
    if (!title || !start || (!allDay && endTime && !end) || (end && (allDay ? end < start : end <= start))) {
      setError("請確認活動日期、時間及 UTC 時差，結束時間須在開始之後。");
      return;
    }
    onConfirm({ title, start, end, allDay, originalDate, deadline, location: String(form.get("location") ?? "").trim() || null });
  }

  return (
    <form onSubmit={submit} className="grid gap-2 rounded-lg border border-stone-200 p-3 text-sm">
      <h4 className="font-semibold">確認活動日期</h4>
      {originalDate && <p>截圖原文：{originalDate}</p>}
      {deadline && <p>報名截止：{deadline}</p>}
      <label className="grid gap-1">活動名稱<input className="input" name="eventName" required maxLength={200} defaultValue={previous?.title ?? field(card.fields, "eventName") ?? ""} /></label>
      <label className="grid gap-1">活動地點<input className="input" name="location" maxLength={250} defaultValue={previous?.location ?? field(card.fields, "address") ?? ""} /></label>
      <label className="flex gap-2"><input type="checkbox" checked={allDay} onChange={(event) => setAllDay(event.target.checked)} />全天活動</label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">開始日期<input className="input" type="date" name="startDate" defaultValue={previous?.start.slice(0, 10) ?? originalDay ?? ""} required /></label>
        <label className="grid min-w-0 gap-1">結束日期<input className="input" type="date" name="endDate" defaultValue={previous?.end?.slice(0, 10)} /></label>
        {!allDay && <>
          <label className="grid min-w-0 gap-1">開始時間<input className="input" type="time" name="startTime" defaultValue={previous?.start.slice(11, 16)} required /></label>
          <label className="grid min-w-0 gap-1">結束時間<input className="input" type="time" name="endTime" defaultValue={previous?.end?.slice(11, 16)} /></label>
          <label className="grid min-w-0 gap-1">UTC 時差<input className="input" name="offset" defaultValue={previous && !previous.allDay ? "Z" : ""} placeholder="+08:00" required pattern="Z|[+-][0-9]{2}:[0-9]{2}" /></label>
        </>}
      </div>
      {error && <p role="alert" className="text-red-800">{error}</p>}
      <button className="button-primary justify-self-start" type="submit">確認並預覽行事曆</button>
    </form>
  );
}
