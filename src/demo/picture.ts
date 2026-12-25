import type { DemoImage } from "./data";

export type Motif = "ramen" | "coffee" | "cake" | "mountain" | "sea" | "house" | "stage" | "headphones" | "bag" | "notes";

const ink = "#33272a";
const scenes: Record<Motif, [background: string, drawing: string]> = {
  ramen: ["#e58a52", `<ellipse cx="260" cy="250" rx="185" ry="62" fill="#fff4dc"/><path d="M75 250a185 145 0 0 0 370 0z" fill="#9f3328"/><ellipse cx="260" cy="248" rx="160" ry="46" fill="#edb84f"/><path d="M150 246q28-28 56 0t56 0 56 0 56 0" fill="none" stroke="#fff0b8" stroke-width="13"/><circle cx="210" cy="232" r="30" fill="#fffaf0"/><circle cx="210" cy="232" r="14" fill="#e9862e"/><path d="M300 222l70-22 14 34-70 18z" fill="#2f4b35"/><path d="M340 60L250 236M372 66L272 238" stroke="#5a2f1d" stroke-width="10"/>`],
  coffee: ["#b98b67", `<ellipse cx="250" cy="338" rx="190" ry="32" fill="#f8ead7"/><path d="M118 168h264v72a132 112 0 0 1-264 0z" fill="#fffaf1"/><path d="M380 188h26a42 42 0 0 1 0 84h-34" fill="none" stroke="#fffaf1" stroke-width="22"/><ellipse cx="250" cy="170" rx="132" ry="34" fill="#6e4027"/><path d="M250 190c-60-22-36-42 0-20 36-22 60-2 0 20z" fill="#f2d3a8"/><path d="M205 112c-22-28 22-36 0-66M262 112c-22-28 22-36 0-66" fill="none" stroke="#f8ead7" stroke-width="9" stroke-linecap="round"/>`],
  cake: ["#eaa3a6", `<ellipse cx="260" cy="330" rx="200" ry="34" fill="#fff7ee"/><path d="M110 226h300l-28 98H138z" fill="#c98645"/><ellipse cx="260" cy="226" rx="152" ry="42" fill="#fff1c9"/><g fill="#cf2f3f"><path d="M160 214c0-60 60-60 60 0-10 26-50 26-60 0z"/><path d="M230 200c0-70 64-70 64 0-10 30-54 30-64 0z"/><path d="M304 214c0-60 60-60 60 0-10 26-50 26-60 0z"/></g><path d="M262 140l-22-24M262 140l24-22M262 140v-32" stroke="#4d7a3f" stroke-width="9"/>`],
  mountain: ["#f0a878", `<circle cx="380" cy="110" r="46" fill="#ffe7a8"/><path d="M0 300L130 120l90 120 90-150 210 210v100H0z" fill="#3f6b72"/><path d="M0 330l150-90 120 80 130-70 120 90v80H0z" fill="#274c50"/><g fill="#fff6ec"><ellipse cx="110" cy="300" rx="120" ry="26"/><ellipse cx="330" cy="286" rx="150" ry="24"/><ellipse cx="430" cy="326" rx="140" ry="28"/></g>`],
  sea: ["#f3b46f", `<circle cx="260" cy="206" r="66" fill="#ffefb0"/><path d="M0 210h520v190H0z" fill="#2f7f93"/><path d="M200 230h120M176 262h168M214 294h92" stroke="#ffe3a0" stroke-width="10" stroke-linecap="round"/><path d="M0 350q130-46 260 0t260 0v50H0z" fill="#e9cf9f"/><path d="M84 250h84l-18 28H100zM124 160v84M124 164l44 66h-44z" fill="#7d3a26" stroke="#7d3a26" stroke-width="5"/>`],
  house: ["#8fb7a2", `<path d="M60 190L260 70l200 120z" fill="#a34a34"/><path d="M96 190h328v190H96z" fill="#fff3df"/><path d="M226 262h72v118h-72z" fill="#7b4a30"/><path d="M130 226h64v64h-64zM328 226h64v64h-64z" fill="#f4c765" stroke="#7b4a30" stroke-width="8"/><path d="M0 380h520v20H0z" fill="#4f7a5b"/><circle cx="470" cy="330" r="52" fill="#4f7a5b"/>`],
  stage: ["#44345f", `<path d="M120 0L30 330h190zM400 0L300 330h190z" fill="#f7d774" opacity=".55"/><path d="M0 330h520v70H0z" fill="#241a38"/><path d="M190 180h140v150H190z" fill="#e4636f"/><path d="M212 202h96v62h-96z" fill="#fff3df"/><g fill="#120c1f"><circle cx="70" cy="372" r="30"/><circle cx="160" cy="382" r="30"/><circle cx="260" cy="374" r="30"/><circle cx="352" cy="384" r="30"/><circle cx="446" cy="372" r="30"/></g>`],
  headphones: ["#d9e2ea", `<path d="M130 250a130 130 0 0 1 260 0" fill="none" stroke="#2f3e55" stroke-width="26"/><rect x="96" y="226" width="66" height="116" rx="30" fill="#4d6a94"/><rect x="358" y="226" width="66" height="116" rx="30" fill="#4d6a94"/>`],
  bag: ["#ece3d2", `<path d="M200 120a60 60 0 0 1 120 0" fill="none" stroke="#6d5230" stroke-width="18"/><rect x="146" y="112" width="228" height="246" rx="52" fill="#a98348"/><rect x="172" y="232" width="176" height="96" rx="18" fill="#8a6733"/><path d="M146 196h228" stroke="#6d5230" stroke-width="10"/>`],
  notes: ["#ffffff", `<g stroke="#d8dfea" stroke-width="3"><path d="M40 90h440M40 140h440M40 190h440M40 240h440M40 290h440M40 340h440"/></g><g fill="none" stroke="${ink}" stroke-width="5"><circle cx="260" cy="110" r="28"/><circle cx="170" cy="206" r="28"/><circle cx="350" cy="206" r="28"/><circle cx="300" cy="306" r="28"/><path d="M241 131l-52 54M279 131l52 54M337 231l-25 50"/></g>`],
};

const escape = (value: string) => value.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

/** Draws a phone screenshot, so the demo needs no real photo. */
export function demoPicture({ motif, title, lines }: Pick<DemoImage, "motif" | "title" | "lines">) {
  const [background, drawing] = scenes[motif];
  const wrapped = lines.flatMap((line) => line.match(/.{1,19}/gu) ?? []).slice(0, 8);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="960" viewBox="0 0 520 960" font-family="'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif" fill="${ink}">
<rect width="520" height="960" fill="#fffdfa"/><text x="30" y="42" font-size="20" font-weight="700">9:41</text><rect x="446" y="26" width="42" height="18" rx="5" fill="none" stroke="${ink}" stroke-width="2"/><rect x="450" y="30" width="28" height="10" rx="2"/>
<g transform="translate(0 70)"><rect width="520" height="400" fill="${background}"/>${drawing}</g>
<text x="30" y="540" font-size="36" font-weight="700">${escape(title)}</text>
${wrapped.map((line, index) => `<text x="30" y="${596 + index * 40}" font-size="24">${escape(line)}</text>`).join("")}
<text x="30" y="930" font-size="18" fill="#8a7a7c">示範圖片，內容皆為虛構</text></svg>`;
}
