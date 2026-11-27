const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const palettes = {
  food: ["#f5e9d5", "#713b24"],
  event: ["#efe8ff", "#542d88"],
  lodging: ["#e2eee8", "#1b594b"],
  travel: ["#e3f2fa", "#1b4869"],
  class_notes: ["#fff4ca", "#664925"],
  shopping: ["#ffe6e9", "#78283c"],
  other: ["#f2f1eb", "#374343"],
};

export function screenshotMarkup(sample) {
  const [background, ink] = palettes[sample.category];
  const detail = sample.case === "ambiguous_date"
    ? sample.body.replace(/^\d{4}-(\d{2})-\d{2}/, "$1/??")
    : sample.body;
  const attribution = sample.source ? "交通部觀光署｜政府資料開放授權條款第1版" : "LiveSave 自製測試素材";
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8">
  <style>
    * { box-sizing: border-box }
    body { margin: 0; padding: 24px; background: ${background}; color: ${ink}; font: 20px system-ui, sans-serif }
    main { padding: 32px 25px; margin-top: 18px; border: 2px solid currentColor; background: #fff; min-height: 360px }
    h1 { font-size: ${sample.category === "event" ? 45 : 34}px; line-height: 1.2; margin: 28px 0; overflow-wrap: anywhere }
    p { line-height: 1.6 } footer { font-size: 12px; margin-top: 16px }
    .blurred { filter: blur(1.1px) }
  </style>
  <body><main><strong>${escape(sample.label)}</strong><h1>${escape(sample.title)}</h1>
    <p class="${sample.case === "ambiguous_date" ? "blurred" : ""}">${escape(detail)}</p>
  </main><footer>${attribution} · ${escape(sample.id)}</footer></body></html>`;
}
