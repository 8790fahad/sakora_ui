import { spawn } from "node:child_process";

const chromePath = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--disable-gpu",
    "--remote-debugging-port=9223",
    "--user-data-dir=C:\\Users\\Microsoft\\Documents\\project\\sakora_ui\\.chrome-profile",
    "about:blank",
  ],
  { stdio: "ignore" }
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
await sleep(800);

const list = await fetch("http://127.0.0.1:9223/json/list").then((response) =>
  response.json()
);
const page = list.find((target) => target.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();

function send(method, params = {}) {
  const msgId = ++id;
  return new Promise((resolve, reject) => {
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
}

ws.addEventListener("message", (event) => {
  const data = JSON.parse(event.data);
  if (data.id && pending.has(data.id)) {
    const { resolve, reject } = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) reject(new Error(JSON.stringify(data.error)));
    else resolve(data.result);
  }
});

await new Promise((resolve) => ws.addEventListener("open", resolve));
await send("Page.enable");
await send("Runtime.enable");

const evalJs = async (expression) => {
  const result = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    console.error("eval error", JSON.stringify(result.exceptionDetails));
  }
  return result.result?.value;
};

await send("Emulation.setDeviceMetricsOverride", {
  width: 390,
  height: 844,
  deviceScaleFactor: 1,
  mobile: true,
});
await send("Page.navigate", { url: "http://127.0.0.1:5173/" });
await sleep(2500);

const metrics = await evalJs(`(() => {
  const h1 = document.querySelector(".landing h1");
  const lead = document.querySelector(".landing .lead");
  const hero = document.querySelector(".landing .hero");
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), right: Math.round(r.right), scroll: el.scrollWidth, client: el.clientWidth };
  };
  return {
    inner: window.innerWidth,
    doc: document.documentElement.scrollWidth,
    h1: box(h1),
    lead: box(lead),
    hero: box(hero),
  };
})()`);
console.log("mobile", JSON.stringify(metrics));

await send("Emulation.setDeviceMetricsOverride", {
  width: 1280,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});
await sleep(400);
const yearly = await evalJs(`(() => {
  document.querySelectorAll(".price-toggle button")[1].click();
  return [...document.querySelectorAll(".pricing .price")].map((p) => p.textContent);
})()`);
console.log("yearly", JSON.stringify(yearly));

await send("Page.navigate", { url: "http://127.0.0.1:5173/register" });
await sleep(1200);
const register = await evalJs(
  `({ path: location.pathname, back: document.body.innerText.includes("Back to Sakora") })`
);
console.log("register", JSON.stringify(register));

ws.close();
chrome.kill();
process.exit(0);
