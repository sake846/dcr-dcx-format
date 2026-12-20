"use strict";
const archiveScenarios = archiveReports(qzssArchive);
let scenarios = archiveScenarios;
const archive = "https://sys.qzss.go.jp/dod/api/get/l1s?id=";
const encoder = new TextEncoder();
const bytes = text => encoder.encode(text).length;
const limit = 200;
const $ = id => document.getElementById(id);

function heading(report) {
  const status = report.status || "試験";
  const marker = "【" + status + "】";
  const title = report.title;
  if (report.archive) return marker + (report.group ? " " + report.group : "") + "\n" + title;
  const rcLabel = report.data.report_classification?.labels?.ja || report.data.report_classification?.labels?.en || report.data.report_classification?.code;
  const classification = rcLabel ? "【" + rcLabel + "】 " : "";
  return classification + report.time + " 発表\n" + title;
}

const bodySeparator = "\n\n";
const previewNode = {name:"QZSS受信局", shortName:"QZSS"};
const standardLayout = {headerSeparator:bodySeparator, blockSeparator:"\n", markerSeparator:"\n"};

function fragmentPrefix(header, marker, first, layout = standardLayout) {
  return (first ? header + layout.headerSeparator : "") + marker + layout.markerSeparator;
}

function japaneseDateTime(value) {
  if (!value) return "";
  const date = new Date(new Date(value).getTime() + 9 * 60 * 60 * 1000);
  if (Number.isNaN(date.getTime())) return "";
  return (date.getUTCMonth() + 1) + "月" + date.getUTCDate() + "日" +
    date.getUTCHours() + "時" + String(date.getUTCMinutes()).padStart(2, "0") + "分";
}

function issueTime(report) {
  if (report.data.report_time?.value) return report.data.report_time.value;
  if (report.day) {
    const time = report.received?.slice(6, 11) || report.packets?.[0]?.[0];
    if (time && /^\d{2}:\d{2}$/u.test(time)) return report.day + "T" + time + ":00+09:00";
  }
  return undefined;
}

const azarashiLayout = {headerSeparator:"\n\n", blockSeparator:"\n\n", markerSeparator:"\n"};
const azarashiDcrLayout = {headerSeparator:"\n", blockSeparator:"\n\n", markerSeparator:"\n"};

function azarashiLabel(field, lang = "ja") {
  if (!field) return "";
  return field.labels?.[lang] || field.labels?.ja || field.labels?.en || field.code || "";
}

function azarashiReportTime(value) {
  if (!value) return "";
  const d = new Date(new Date(value).getTime() + 9 * 60 * 60 * 1000);
  if (Number.isNaN(d.getTime())) return "";
  return (d.getUTCMonth() + 1) + "月" + d.getUTCDate() + "日" + d.getUTCHours() + "時" + d.getUTCMinutes() + "分";
}

function azarashiDayHourMinute(tv, undefinedTemplate) {
  if (tv?.value) {
    const d = new Date(new Date(tv.value).getTime() + 9 * 60 * 60 * 1000);
    if (!Number.isNaN(d.getTime())) return d.getUTCDate() + "日" + d.getUTCHours() + "時" + d.getUTCMinutes() + "分";
  }
  const s = tv?.source;
  if (!s) return "";
  const code = (s.day << 11) | (s.hour << 6) | s.minute;
  return undefinedTemplate.replace("%d", String(code));
}

function azarashiAmbiguousTime(tv, du) {
  if (!tv?.value) return azarashiDayHourMinute(tv, "日時(コード番号：%d)");
  const utc = new Date(tv.value);
  const lt = new Date(utc.getTime() + 9 * 60 * 60 * 1000);
  const m = lt.getUTCMonth() + 1, d = lt.getUTCDate(), h = lt.getUTCHours(), min = lt.getUTCMinutes();
  return [
    m + "月" + d + "日" + h + "時" + min + "分",
    m + "月" + d + "日" + h + "時" + min + "分頃",
    m + "月" + d + "日" + h + "時" + min + "分頃",
    m + "月" + d + "日" + h + "時" + min + "分頃",
    m + "月" + d + "日" + h + "時頃",
    (utc.getUTCMonth() + 1) + "月" + utc.getUTCDate() + "日頃",
    m + "月頃",
    lt.getUTCFullYear() + "年頃"
  ][du] ?? "";
}

function azarashiLatLon(pos) {
  const s = pos?.source;
  if (!s) return "";
  const lat = s.latitude ?? {
    hemisphere:s.latitude_hemisphere, degrees:s.latitude_degrees, minutes:s.latitude_minutes, seconds:s.latitude_seconds
  };
  const lon = s.longitude ?? {
    hemisphere:s.longitude_hemisphere, degrees:s.longitude_degrees, minutes:s.longitude_minutes, seconds:s.longitude_seconds
  };
  return (lat.hemisphere ? "南緯" : "北緯") + lat.degrees + "度" + lat.minutes + "分" + lat.seconds + "秒 " +
    (lon.hemisphere ? "西経" : "東経") + lon.degrees + "度" + lon.minutes + "分" + lon.seconds + "秒";
}

function azarashiIsoReportTime(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return "--" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0") +
    "T" + String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0") + "Z";
}

function azarashiIsoArrivalTime(tv) {
  if (tv?.value) {
    const d = new Date(tv.value);
    if (!Number.isNaN(d.getTime())) {
      return "---" + String(d.getUTCDate()).padStart(2, "0") + "T" +
        String(d.getUTCHours()).padStart(2, "0") + ":" + String(d.getUTCMinutes()).padStart(2, "0") + "Z";
    }
  }
  const s = tv?.source;
  if (!s) return "";
  if (s.hour === 31 && s.minute === 63) return "Tsunami arrival expected";
  if (s.day === 0 && s.hour === 30 && s.minute === 62) return "No data";
  return "Undefined Expected Tsunami Arrival Time (Code: " + ((s.day << 11) | (s.hour << 6) | s.minute) + ")";
}

function azarashiDcrFormat(report) {
  const data = report.data;
  const cat = Number(report.cat ?? data.disaster_category?.code);
  const rc = data.report_classification?.code;
  const it = data.information_type?.code;
  const p = lines => lines.filter(Boolean).join("\n");

  if (cat === 6) {
    const rcEn = {"0":"Unused","1":"Maximum Priority","2":"Priority","3":"Normal","7":"Training/Test"}[rc] || azarashiLabel(data.report_classification, "en");
    const itEn = {"0":"Announcement","1":"Correction","2":"Cancellation"}[it] || azarashiLabel(data.information_type, "en");
    const potEn = {"0":"No tsunamigenic potential","1":"Possibility of a destructive Pacific-wide tsunami",
      "2":"Possibility of a destructive regional tsunami","3":"Possibility of a destructive local tsunami",
      "4":"Very small possibility of a destructive local tsunami","7":"Other tsunamigenic potential"}[data.tsunamigenic_potential?.code] ||
      azarashiLabel(data.tsunamigenic_potential, "en");
    let head = "JMA-DC Report (Northwest Pacific Tsunami) (" + itEn + ") (" + rcEn + ")";
    if (rc === "7") head += "\n*** TRAINING/TEST ***";
    else if (it === "2") head += "\n*** CANCELLATION ***";
    const blocks = [potEn + ".", "Time of Issue: " + azarashiIsoReportTime(data.report_time?.value)];
    for (const f of data.forecasts ?? []) {
      blocks.push(p([
        "Expected Tsunami Arrival Time: " + azarashiIsoArrivalTime(f.arrival),
        "Tsunami Height: " + azarashiLabel(f.height, "en"),
        "Coastal Region: " + azarashiLabel(f.region, "en")
      ]));
    }
    return {header:head, blocks, layout:azarashiDcrLayout};
  }

  let head = "防災気象情報(" + azarashiLabel(data.disaster_category) + ")(" +
    azarashiLabel(data.information_type) + ")(" + azarashiLabel(data.report_classification) + ")";
  if (rc === "7") head += "\n*** これは訓練です ***";
  else if (it === "2") head += "\n*** 取り消しされました ***";

  const reportTime = "発表時刻: " + azarashiReportTime(data.report_time?.value);
  const notices = (data.notifications ?? []).map(n => azarashiLabel(n)).filter(Boolean);

  if (cat === 1) {
    const lead = p(["緊急地震速報", ...notices]);
    const assumptive = data.depth?.code === "10" && data.magnitude?.code === "10" ? "(仮定震源要素)" : "";
    const details = [
      "震央地名: " + azarashiLabel(data.epicenter),
      "地震発生時刻: " + azarashiDayHourMinute(data.occurrence_time, "地震発生時刻(コード番号：%d)"),
      "深さ: " + azarashiLabel(data.depth) + assumptive,
      "マグニチュード: " + azarashiLabel(data.magnitude) + assumptive,
      "震度(下限): " + azarashiLabel(data.intensity_lower),
      "震度(上限): " + azarashiLabel(data.intensity_upper)
    ];
    if (data.long_period_ground_motion_lower?.code && data.long_period_ground_motion_lower.code !== "0")
      details.push("長周期地震動階級(下限): " + azarashiLabel(data.long_period_ground_motion_lower));
    if (data.long_period_ground_motion_upper?.code && data.long_period_ground_motion_upper.code !== "0")
      details.push("長周期地震動階級(上限): " + azarashiLabel(data.long_period_ground_motion_upper));
    if (data.target_regions?.length) details.push(data.target_regions.map(r => azarashiLabel(r)).join("、"));
    return {header:head, blocks:[lead, reportTime, p(details)], layout:azarashiDcrLayout};
  }
  if (cat === 2) {
    const occurred = azarashiDayHourMinute(data.occurrence_time, "地震発生時刻(コード番号：%d)");
    const lead = p([occurred + "ころ、地震がありました。", ...notices]);
    const details = [
      "震央地名: " + azarashiLabel(data.epicenter),
      "緯度・経度: " + azarashiLatLon(data.position),
      "深さ: " + azarashiLabel(data.depth),
      "マグニチュード: " + azarashiLabel(data.magnitude)
    ];
    return {header:head, blocks:[lead, reportTime, p(details)], layout:azarashiDcrLayout};
  }
  if (cat === 3) {
    const occurred = azarashiDayHourMinute(data.occurrence_time, "地震発生時刻(コード番号：%d)");
    const lead = occurred + "ころ、地震による強い揺れを感じました。";
    const blocks = [lead, reportTime, ...(data.observations ?? []).map(o => p(["震度: " + azarashiLabel(o.intensity), azarashiLabel(o.region)]))];
    return {header:head, blocks, layout:azarashiDcrLayout};
  }
  if (cat === 4) {
    const lead = "南海トラフ地震に関連する情報が発表されました。";
    const body = p([reportTime, "地震関連情報: " + azarashiLabel(data.information_serial), report.original || ""]);
    return {header:head, blocks:[lead, body], layout:azarashiDcrLayout};
  }
  if (cat === 5) {
    const lead = p([azarashiLabel(data.warning) + "を発表しました。", ...notices]);
    const blocks = [lead, reportTime];
    for (const f of data.forecasts ?? []) {
      const s = f.arrival?.source;
      const ta = f.arrival?.value ? azarashiDayHourMinute(f.arrival) :
        s?.hour === 31 && s?.minute === 63 ? "津波到達中と推測" :
        s?.day === 0 && s?.hour === 30 && s?.minute === 62 ? "該当情報なし" :
        azarashiDayHourMinute(f.arrival, "津波到達予想時刻(コード番号：%d)");
      blocks.push(p(["津波到達予想時刻: " + ta, "津波の高さ: " + azarashiLabel(f.height), azarashiLabel(f.region)]));
    }
    return {header:head, blocks, layout:azarashiDcrLayout};
  }
  if (cat === 8) {
    const lead = "火山に関連する情報をお知らせします。";
    const details = ["火山名: " + azarashiLabel(data.volcano)];
    const du = Number(data.activity_time_ambiguity?.code ?? 0);
    if (du < 6) details.push("日時: " + azarashiAmbiguousTime(data.activity_time, du));
    details.push("現象: " + azarashiLabel(data.warning));
    const regions = (data.target_regions ?? []).map(r => azarashiLabel(r)).join("、");
    return {header:head, blocks:[lead, reportTime, p(details), regions].filter(Boolean), layout:azarashiDcrLayout};
  }
  if (cat === 9) {
    const lead = "降灰に関連する情報をお知らせします。";
    const summary = p([
      azarashiLabel(data.warning_type),
      "火山名: " + azarashiLabel(data.volcano),
      "日時: " + azarashiDayHourMinute(data.activity_time, "日時(コード番号：%d)")
    ]);
    const forecasts = (data.forecasts ?? []).map(f => p([
      "基点時刻からの時間: " + azarashiLabel(f.elapsed_time),
      "現象: " + azarashiLabel(f.warning),
      azarashiLabel(f.region)
    ]));
    return {header:head, blocks:[lead, reportTime, summary, ...forecasts], layout:azarashiDcrLayout};
  }
  if (cat === 10) {
    const lead = "気象に関連する情報をお知らせします。";
    const state = azarashiLabel(data.warning_state);
    const warnings = (data.warnings ?? []).map(w => p(["警報等情報要素: " + azarashiLabel(w.warning) + "(" + state + ")", azarashiLabel(w.region)]));
    return {header:head, blocks:[lead, reportTime, ...warnings], layout:azarashiDcrLayout};
  }
  if (cat === 11) {
    const lead = "河川の氾濫に関連する情報をお知らせします。";
    const levels = (data.warnings ?? []).map(w => p(["警報レベル: " + azarashiLabel(w.warning), azarashiLabel(w.region)]));
    return {header:head, blocks:[lead, reportTime, ...levels], layout:azarashiDcrLayout};
  }
  if (cat === 12) {
    const lead = "台風解析・予報情報が発表されました。";
    const tn = data.typhoon_number?.value;
    const eh = data.elapsed_hours?.value;
    const cp = data.central_pressure?.value;
    const mw = data.maximum_wind_speed?.value;
    const mg = data.maximum_gust_speed?.value;
    const details = [
      "台風番号: " + (tn >= 1 && tn <= 99 ? tn + "号" : "台風番号(コード番号：" + tn + ")"),
      "基点時刻: " + azarashiDayHourMinute(data.reference_time, "基点時刻(コード番号：%d)"),
      "基点時刻分類: " + azarashiLabel(data.reference_time_type),
      "情報の基点時刻(実況)からの経過時間: " + (eh >= 0 && eh <= 127 ? eh + "時間後" : "情報の基点時刻からの経過時間(コード番号：" + eh + ")"),
      "大きさ: " + azarashiLabel(data.scale_category),
      "強さ: " + azarashiLabel(data.intensity_category),
      "緯度・経度: " + azarashiLatLon(data.position),
      "中心気圧: " + (cp >= 0 && cp <= 1100 ? cp + "hPa" : "中心気圧(コード番号：" + cp + ")"),
      "最大風速: " + (mw === 0 ? "不明" : mw >= 15 && mw <= 105 ? mw + "m/s" : "最大風速(コード番号：" + mw + ")"),
      "最大瞬間風速: " + (mg === 0 ? "不明" : mg >= 15 && mg <= 105 ? mg + "m/s" : "最大瞬間風速(コード番号：" + mg + ")")
    ];
    return {header:head, blocks:[lead, reportTime, p(details)], layout:azarashiDcrLayout};
  }
  if (cat === 14) {
    const lead = "海上警報が発表されました。";
    const warnings = (data.warnings ?? []).map(w => p(["警報等情報要素: " + azarashiLabel(w.warning), azarashiLabel(w.region)]));
    return {header:head, blocks:[lead, reportTime, ...warnings], layout:azarashiDcrLayout};
  }
  return {header:head, blocks:[reportTime, ...report.blocks].filter(Boolean), layout:azarashiLayout};
}

function azarashiFormat(report) {
  if (!report.archive && (report.cat || report.data.disaster_category)) return azarashiDcrFormat(report);
  const data = report.data;
  const category = data.hazard?.type?.labels?.ja || data.hazard?.type?.labels?.en || report.title;
  const informationType = data.information_type ? (data.information_type.labels?.ja || data.information_type.labels?.en) :
    data.message_type ? (data.message_type.labels?.ja || data.message_type.labels?.en) : "情報";
  const classification = data.report_classification
    ? (data.report_classification.labels?.ja || data.report_classification.labels?.en)
    : report.status || "発表";
  const header = "防災気象情報(" + category + ")(" + (informationType || "情報") + ")(" + classification + ")";
  const blocks = [];
  if (data.report_classification?.code === "7" || data.message_type?.code === "0")
    blocks.push("*** これは訓練です ***");
  else if (report.status === "取消" || report.status === "解除" || report.status === "誤報取消")
    blocks.push("*** 取り消しされました ***");

  const notices = (data.notifications || []).map(item => item.labels?.ja || item.labels?.en).filter(Boolean);
  if (notices.length) blocks.push(...notices);
  const instruction = data.instruction?.content?.status === "valid"
    ? data.instruction.content.labels?.ja || data.instruction.content.labels?.en : "";
  if (instruction) blocks.push(instruction);
  if (report.original) blocks.push(report.original);

  const noticeText = notices.join("\n") + "\n" + instruction + "\n" + (report.original || "");
  const detailLines = report.blocks.filter(block => block && !noticeText.includes(block));
  const lead = {
    "緊急地震速報":"緊急地震速報が発表されました。",
    "震源情報":"地震がありました。",
    "震度情報":"地震による揺れを観測しました。",
    "南海トラフ地震臨時情報":"南海トラフ地震に関連する情報が発表されました。",
    "津波情報":"津波に関する情報が発表されました。",
    "北西太平洋津波情報":"北西太平洋の津波に関する情報です。",
    "気象警報":"気象に関連する情報をお知らせします。",
    "洪水情報":"河川の氾濫に関連する情報をお知らせします。",
    "台風情報":"台風解析・予報情報が発表されました。",
    "海上警報":"海上警報が発表されました。"
  }[report.title.replace(/\s+(発表|訂正|取消|解除)$/u, "").replace(/ 全文$/u, "")];
  const title = report.title.replace(/\s+(発表|訂正|取消|解除)$/u, "").replace(/ 全文$/u, "");
  const leadText = lead || (data.volcano ? "火山に関連する情報をお知らせします。" : data.warning_type
    ? "降灰に関連する情報をお知らせします。" : /津波/u.test(title) ? title + "を発表しました。"
      : data.hazard ? category + "に関する情報が発表されました。" : "");
  if (leadText && !notices.length && !instruction && !report.original) blocks.push(leadText);

  const published = japaneseDateTime(issueTime(report));
  if (published) blocks.push("発表時刻: " + published);
  blocks.push(...detailLines.map(block => block
    .replace(/^対象 /u, "対象地域: ")
    .replace(/^発生見込み /u, "発生見込み: ")
    .replace(/^継続見込み /u, "継続見込み: ")
    .replace(/^到達予想 /u, "津波到達予想時刻: ")
    .replace(/／津波高 /u, "\n津波の高さ: ")
    .replace(/^震央 /u, "震央地名: ")
    .replace(/^発生 /u, "地震発生時刻: ")
    .replace(/^重大度 /u, "重大度: ")
    .replace(/^配信元 /u, "配信元: ")));

  if (!blocks.length) blocks.push(...report.blocks);
  return {header, blocks, layout:standardLayout};
}

const nonRegionLinePattern = /^(?:\([0-9A-F]{4} \d+\/\d+\)|(?:☀|🌊|🌋|🌀|⛄|🌧|💨|🌪|🏔|🌫|🚨) |震源 |規模 |震度|長周期地震動階級 |発生 |震源座標 |津波発生可能性 |基準時刻|大きさ |強さ |中心気圧 |最大風速 |最大瞬間風速 |台風中心 |重大度 |発生見込み |継続見込み |主範囲中心 |追加範囲中心 |長半径 |解除$)|[、。]| 活動 \d{2}\/\d{2} \d{2}:\d{2}$/u;
const isCompactRegionLine = line => Boolean(line) && !nonRegionLinePattern.test(line);

function compactMeshtasticPacket(packet) {
  const sections = packet.split("\n\n");
  const hasHeader = /^【.+】/u.test(sections[0] || "");
  const isFreeText = hasHeader && /\n南海トラフ地震臨時情報/u.test(sections[0]);
  return sections.map((section, index) => {
    if ((index === 0 && hasHeader) || isFreeText) return section;
    const out = [];
    for (const line of section.split("\n")) {
      if (out.length && isCompactRegionLine(out[out.length - 1]) && isCompactRegionLine(line)) {
        out[out.length - 1] += "・" + line;
      } else {
        out.push(line);
      }
    }
    return out.join("\n");
  }).join("\n");
}

function outputFormat(report, mode) {
  if (mode === "azarashi") return azarashiFormat(report);
  if (mode === "english") return formatQzssEnglish(report);
  return {header:heading(report), blocks:report.blocks, layout:standardLayout};
}

async function packetize(report, mode = "meshtastic") {
  if (report.data.complete === false) return [];
  if (mode === "no-newlines") {
    return (await packetize(report, "meshtastic")).map(compactMeshtasticPacket);
  }
  const fmt = outputFormat(report, mode);
  const {header, blocks, layout} = fmt;
  const useGapRules = mode === "meshtastic" || mode === "english";
  const targetSet = new Set(fmt.targetBlocks ?? report.targetBlocks ?? []);
  const instructionSet = new Set(fmt.instructionBlocks ?? report.instructionBlocks ?? []);
  const gapBeforeSet = new Set(fmt.gapBeforeBlocks ?? report.gapBeforeBlocks ?? []);
  const isTarget = text => targetSet.has(text) || /^対象 /u.test(text);
  const isInstruction = text => instructionSet.has(text);
  const joinWithTargetGap = list => {
    let acc = "", prevTarget = false, prevInstr = false;
    for (const b of list) {
      const t = isTarget(b), ins = isInstruction(b);
      if (acc) {
        const sep = useGapRules && (t || prevTarget || gapBeforeSet.has(b) || (prevInstr && !ins))
          ? "\n\n" : layout.blockSeparator;
        acc += sep + b;
      } else {
        acc = b;
      }
      prevTarget = t;
      prevInstr = ins;
    }
    return acc;
  };
  const all = blocks.length ? header + layout.headerSeparator + joinWithTargetGap(blocks) : header;
  if (bytes(all) <= limit) return [all];
  if (mode === "azarashi") {
    return splitLongBlock(all, limit).map(chunk => chunk.replace(/^\n+|\n+$/gu, "")).filter(Boolean);
  }
  const identity = [report.archive ? null : report.time, report.archive, fmt.status ?? report.status, fmt.title ?? report.title, blocks];
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(identity)));
  const id = Array.from(new Uint8Array(hash).slice(0, 2), part => part.toString(16).padStart(2,"0")).join("").toUpperCase();
  let digits = 1;
  let bodies;
  do {
    const maxNumber = "9".repeat(digits);
    const marker = "(" + id + " 1/" + maxNumber + ")";
    const continuationMarker = "(" + id + " " + maxNumber + "/" + maxNumber + ")";
    const firstRoom = limit - bytes(fragmentPrefix(header, marker, true, layout));
    const continuationRoom = limit - bytes(fragmentPrefix(header, continuationMarker, false, layout));
    if (firstRoom < 4 || continuationRoom < 4) throw new Error("見出しが長すぎます");

    bodies = [];
    let body = "";
    let prevIsTarget = false;
    let prevIsInstruction = false;
    const queue = blocks.map(text => ({text, target:isTarget(text), instruction:isInstruction(text), gapBefore:gapBeforeSet.has(text)}));
    while (queue.length) {
      const item = queue.shift();
      const room = bodies.length ? continuationRoom : firstRoom;
      const sep = useGapRules && (item.target || prevIsTarget || item.gapBefore || (prevIsInstruction && !item.instruction))
        ? "\n\n" : layout.blockSeparator;
      const next = body ? body + sep + item.text : item.text;
      if (bytes(next) <= room) {
        body = next;
        prevIsTarget = item.target;
        prevIsInstruction = item.instruction;
      } else if (body) {
        const splitPair = item.target && item.text.includes("・")
          ? splitTargetAtNakaguro(item.text, room - bytes(body + sep)) : null;
        if (splitPair) {
          bodies.push(body + sep + splitPair[0]);
          body = "";
          prevIsTarget = false;
          prevIsInstruction = false;
          queue.unshift({...item, text: splitPair[1]});
        } else {
          bodies.push(body);
          body = "";
          prevIsTarget = false;
          prevIsInstruction = false;
          queue.unshift(item);
        }
      } else {
        const splitPair = item.target && item.text.includes("・")
          ? splitTargetAtNakaguro(item.text, room) : null;
        if (splitPair) {
          bodies.push(splitPair[0]);
          prevIsTarget = false;
          prevIsInstruction = false;
          queue.unshift({...item, text: splitPair[1]});
        } else {
          const [first, ...rest] = splitLongBlock(item.text, room, item.target);
          bodies.push(first);
          prevIsTarget = false;
          prevIsInstruction = false;
          if (rest.length) queue.unshift({text:rest.join(item.text.includes("\n") ? "\n" : ""), target:item.target, instruction:item.instruction});
        }
      }
    }
    if (body) bodies.push(body);
  } while (String(bodies.length).length > digits++);
  return bodies.map((body, index) =>
    fragmentPrefix(header, "(" + id + " " + (index + 1) + "/" + bodies.length + ")", index === 0, layout) + body);
}

function splitTargetAtNakaguro(text, maxBytes) {
  let cut = 0;
  let index = 0;
  while (true) {
    const next = text.indexOf("・", index);
    if (next < 0) break;
    const end = next + 1;
    if (end < text.length && bytes(text.slice(0, end)) <= maxBytes) {
      cut = end;
      index = end;
    } else {
      break;
    }
  }
  return cut ? [text.slice(0, cut), text.slice(cut)] : null;
}

function splitLongBlock(block, room, allowNakaguro = false) {
  if (bytes(block) <= room) return [block];
  if (block.includes("\n")) {
    const chunks = [];
    let current = "";
    for (const line of block.split("\n")) {
      const next = current ? current + "\n" + line : line;
      if (bytes(next) <= room) {
        current = next;
      } else {
        if (current) chunks.push(current);
        if (bytes(line) <= room) {
          current = line;
        } else {
          const lineParts = splitLongBlock(line, room, allowNakaguro);
          chunks.push(...lineParts.slice(0, -1));
          current = lineParts[lineParts.length - 1];
        }
      }
    }
    if (current) chunks.push(current);
    return chunks;
  }
  const boundaryPattern = allowNakaguro || /^(対象 |震度|予報 )/u.test(block) ? /[・／　 ]/u : /[／　 ]/u;
  const parts = [];
  let rest = block;
  while (bytes(rest) > room) {
    let size = 0;
    let end = 0;
    let boundary = 0;
    for (const char of rest) {
      size += bytes(char);
      if (size > room) break;
      end += char.length;
      if (boundaryPattern.test(char)) boundary = end;
    }
    let cut = boundary || end;
    while (cut > 0 && /^[、。，．・：；？！）」』】〕〉》]/u.test(rest.slice(cut))) {
      const chars = Array.from(rest.slice(0, cut));
      if (chars.length <= 1) break;
      chars.pop();
      cut = chars.join("").length;
    }
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  parts.push(rest);
  return parts;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function link(href, text) {
  const anchor = element("a", "", text);
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  return anchor;
}

function renderDevice(id, width, height, packets, report) {
  const device = $(id);
  const phone = id === "phone";
  const panel = Math.floor(width * .88);
  const bubble = Math.floor((panel - 12) * .80);
  const top = phone ? 47 : Math.floor(height * .10);
  const viewport = element("div", "viewport");
  const screen = element("div", phone ? "screen phone" : "screen");
  screen.style.cssText = "--width:" + width + "px;--height:" + height + "px;--top:" + top + "px;--rail:" + (phone ? 0 : width - panel) + "px;--bubble:" + bubble + "px;--chat:" + Math.floor(Math.floor(height * .90) * .88) + "px";
  screen.append(element("div", "screen-title", report.manual ? report.kind + " 生データ" : "QZSS 試験通報"));
  const body = element("div", "screen-body");
  if (!phone) {
    const rail = element("div","rail");
    rail.setAttribute("aria-hidden","true");
    rail.append(element("span"));
    body.append(rail);
  }
  const thread = element("div","thread");
  thread.tabIndex = 0;
  thread.setAttribute("aria-label", device.querySelector("h2").textContent + "のチャット");
  const receiveTime = report.received.slice(6, 11);
  for (const packet of packets) {
    const entry = element("div","packet");
    if (phone) entry.append(element("div","meta",previewNode.name + " ・ " + receiveTime));
    const bubbleText = (phone ? "" : previewNode.shortName + " " + receiveTime + "\n") + packet;
    entry.append(element("div","bubble",bubbleText));
    thread.append(entry);
  }
  body.append(thread);
  screen.append(body, element("div","compose","メッセージ"));
  viewport.append(screen);
  device.querySelector(".viewport")?.remove();
  device.append(viewport);
}

function renderDeckPro(packets, report) {
  const device = $("deck-pro");
  const viewport = element("div", "viewport");
  const screen = element("div", "screen inkhud");
  screen.append(element("div", "inkhud-title", "Channel 0: QZSS"));
  const body = element("div", "screen-body");
  const thread = element("div", "thread inkhud-thread");
  thread.tabIndex = 0;
  thread.setAttribute("aria-label", "T-Deck Proのチャット");
  const sender = previewNode.shortName + " - " + report.received.slice(6, 11);
  for (const packet of packets) {
    const entry = element("div", "packet");
    entry.append(element("div", "inkhud-meta", sender), element("div", "inkhud-message", packet));
    thread.append(entry);
  }
  body.append(thread);
  screen.append(body);
  viewport.append(screen);
  device.querySelector(".viewport")?.remove();
  device.insertBefore(viewport, device.querySelector(".device-note"));
}

const reportList = $("reports");
let activeReport = -1;
let searchable = scenarios.map(report => [report.kind, report.time, report.title, report.status, report.group, ...report.blocks].join(" ").normalize("NFKC").toLowerCase());
const snapshots = qzssArchive.runs.filter(run => run.files.length);
const observations = snapshots.reduce((sum, run) => sum + run.frames, 0);
$("coverage").textContent = snapshots.map(run => run.kind + " " + run.distinct + "電文").join(" ／ ") +
  " ・ 配信記録 " + observations.toLocaleString("ja-JP") + "件";

function filterReports() {
  const kind = $("kind").value;
  const words = $("search").value.trim().normalize("NFKC").toLowerCase().split(/\s+/u);
  const matches = scenarios.map((report, index) => index).filter(index =>
    (!kind || scenarios[index].kind === kind) && words.every(word => searchable[index].includes(word)));
  if (!matches.includes(activeReport)) activeReport = matches[0] ?? -1;
  $("result-count").textContent = matches.length + "件の通報";
  $("no-results").hidden = matches.length > 0;
  reportList.hidden = !matches.length;
  $("report-content").hidden = !matches.length;
  reportList.replaceChildren(...matches.map(index => {
    const report = scenarios[index];
    const region = report.blocks.find(block => block.startsWith("対象 ")) || report.targetBlocks?.[0];
    const extra = [report.manual ? "生データ入力" : report.group, region?.replace(/^対象 /u, "")].filter(Boolean).join(" ・ ");
    const item = element("li");
    const button = element("button", "report-row");
    button.type = "button";
    button.dataset.index = index;
    const state = report.status && report.status !== "発表" ? " ・ " + report.status : "";
    button.append(element("span", "", report.time + " ・ " + report.kind + state),
      element("strong", "", report.title));
    if (extra) button.append(element("span", "", extra));
    item.append(button);
    return item;
  }));
  selectReport(activeReport);
  const active = reportList.querySelector('[aria-current="true"]');
  if (active) {
    const top = active.getBoundingClientRect().top - reportList.getBoundingClientRect().top;
    if (top < 0 || top + active.offsetHeight > reportList.clientHeight)
      reportList.scrollTop += top;
  }
}

function selectReport(index) {
  activeReport = index;
  for (const button of reportList.querySelectorAll("button")) {
    const active = Number(button.dataset.index) === index;
    button.tabIndex = active ? 0 : -1;
    button.setAttribute("aria-current", String(active));
  }
  render().catch(showError);
}

const parameterNames = {
  version:"バージョン (Vn)", report_time:"発表時刻 (At)", report_classification:"通報区分 (Rc)",
  disaster_category:"災害種別 (Dc)", information_type:"情報タイプ (It)",
  message_type:"メッセージ種別", country:"国・地域", provider:"配信機関", severity:"重大度", duration:"継続時間",
  hazard:"災害", type:"種別", category:"分類", definition:"定義", onset:"発生見込み", occurrence_time:"発生時刻",
  instruction:"行動指示", library:"指示ライブラリ", library_version:"ライブラリ版", content:"文言",
  target_regions:"対象地域", notifications:"防災上の留意事項", warning:"警報", warning_type:"予報種別",
  warning_state:"発表状態", observations:"観測", forecasts:"予報", warnings:"地域別の警報",
  region:"地域", intensity:"震度", height:"津波の高さ", arrival:"到達予想", elapsed_time:"発表からの経過時間",
  tsunamigenic_potential:"津波発生可能性", typhoon_number:"台風番号", reference_time:"基準時刻",
  reference_time_type:"基準時刻の種別", elapsed_hours:"基準時刻からの経過", scale_category:"台風の大きさ",
  intensity_category:"台風の強さ", central_pressure:"中心気圧", maximum_wind_speed:"最大風速",
  maximum_gust_speed:"最大瞬間風速", unsupported_payload:"未対応の電文項目", target_area_status:"対象範囲の復号状態",
  nwp_tsunami_height:"津波の高さ", depth:"震源の深さ", magnitude:"マグニチュード", epicenter:"震央地名", position:"位置",
  intensity_lower:"予想震度の下限", intensity_upper:"予想震度の上限",
  long_period_ground_motion_lower:"長周期地震動階級の下限", long_period_ground_motion_upper:"長周期地震動階級の上限",
  volcano:"火山", activity_time:"火山活動時刻", activity_time_ambiguity:"活動時刻の曖昧さ",
  main_ellipse:"主楕円", specific_settings:"追加設定", refined_ellipse:"補正後の主楕円",
  evacuation:"追加の避難情報", direction:"避難方向", ellipse:"追加楕円", centre:"中心",
  latitude:"緯度（°）", longitude:"経度（°）", latitude_deg:"緯度（°）", longitude_deg:"経度（°）",
  semi_major_axis_km:"長半径（km）", semi_minor_axis_km:"短半径（km）", azimuth_deg:"方位（°、東基準）",
  information_serial:"地震関連情報番号", page:"衛星電文ページ", number:"ページ番号", total:"総ページ数",
  content_hex:"本文（16進）", complete:"全ページ受信", pages:"受信ページ"
};

function parameterRows(data, path = "") {
  return Object.entries(data).flatMap(([key, value]) => {
    const [field, number] = key.split(" ");
    const name = (path ? path + " › " : "") + (parameterNames[field] || field) + (number ? " " + number : "");
    if (Array.isArray(value) && value.every(item => item === null || typeof item !== "object"))
      return [[name, value.join("、"), ""]];
    if (Array.isArray(value))
      return value.flatMap((item, index) => parameterRows({[key + " " + (index + 1)]:item}, path));
    if (value == null || typeof value !== "object")
      return [[name, value === true ? "はい" : value === false ? "いいえ" : String(value ?? "—"), ""]];
    if ("status" in value) {
      if (value.value && typeof value.value === "object") return parameterRows(value.value, name);
      const label = value.labels?.ja || value.labels?.en;
      const text = label ?? (value.value == null ? "—" : String(value.value) + (value.unit ? " " + value.unit : ""));
      return [[name, text, value.code ?? ""]];
    }
    return parameterRows(value, name);
  });
}

function sourceWording(report) {
  const data = report.data;
  if (report.original) return [report.original];
  if (data.complete === false) return ["全ページが揃うまで本文を復元できません。"];
  const instruction = data.instruction?.content;
  return [
    ...(data.notifications ?? []).map(item => item.labels?.ja || item.labels?.en),
    instruction?.status === "valid" && (instruction.labels?.ja || instruction.labels?.en),
    data.evacuation?.direction?.labels?.ja || data.evacuation?.direction?.labels?.en
  ].filter(Boolean);
}

function renderParamSection(rows, title) {
  if (!rows.length) return [];
  const head = element("tr", "param-group");
  const th = element("th", "", title);
  th.colSpan = 3;
  th.scope = "colgroup";
  head.append(th);
  return [head, ...rows.map(values => {
    const row = element("tr");
    row.append(...values.map(value => element("td", "", value)));
    return row;
  })];
}

function renderOriginal(report) {
  const words = sourceWording(report);
  $("original-text").replaceChildren(...(words.length
    ? words.map(text => element("blockquote", "original-text", text))
    : [element("p", "", "この電文には独立した本文・指示文がありません。通報内容は下のパラメータで確認できます。")]));
  let rows;
  if (!report.archive) {
    const commonKeys = ["report_classification", "disaster_category", "information_type", "report_time"];
    const commonData = {};
    const bodyData = {};
    for (const key of commonKeys) {
      if (key in report.data) commonData[key] = report.data[key];
    }
    for (const [key, value] of Object.entries(report.data)) {
      if (!commonKeys.includes(key) && key !== "version") bodyData[key] = value;
    }
    if ("version" in report.data) bodyData.version = report.data.version;
    const dcName = report.data.disaster_category?.labels?.ja || report.title;
    rows = [
      ...renderParamSection(parameterRows(commonData), "1. DCR (MT43) 共通ヘッダ"),
      ...renderParamSection(parameterRows(bodyData), "2. 災害種別項目（" + dcName + "）")
    ];
  } else {
    rows = parameterRows(report.data).map(values => {
      const row = element("tr");
      row.append(...values.map(value => element("td", "", value)));
      return row;
    });
  }
  $("parameters").replaceChildren(...rows);
  $("raw-note").textContent = report.manual
    ? "入力された生データを受信時刻の例とともに表示しています。受信時刻は現在時刻で補っています。"
    : report.satellitePages
      ? "結合に使った衛星電文と元のページ番号を配信時刻順に表示しています。"
      : "アーカイブの各レコードを時刻順に表示。複数衛星の同じ時刻も含みます。";
  $("decoded").textContent = JSON.stringify(report.data, null, 2);
  const list = $("repetitions");
  list.replaceChildren();
  if (!report.packets.length) return;
  const table = element("table");
  const head = table.createTHead().insertRow();
  const headers = ["配信時刻（JST）", report.manual ? "入力元" : "衛星"];
  if (report.satellitePages) headers.push("衛星ページ");
  headers.push("元の電文（16進）");
  for (const label of headers) head.append(element("th", "", label));
  const body = table.createTBody();
  for (const [time, satellite, raw, page] of report.packets) {
    const row = body.insertRow();
    row.insertCell().textContent = time;
    if (report.manual) row.insertCell().textContent = satellite;
    else {
      const file = satellite + "_" + report.day.replaceAll("-","") + ".l1s";
      row.insertCell().append(link(archive + file, satellite));
    }
    if (report.satellitePages) row.insertCell().textContent = page + "/" + report.data.total;
    row.insertCell().textContent = raw;
  }
  list.append(table);
}

let renderId = 0;
async function render() {
  const requestId = ++renderId;
  if (activeReport < 0) return;
  const report = scenarios[activeReport];
  const mode = $("format").value;
  const selectedFormat = outputFormat(report, mode);
  const loraPackets = mode === "no-newlines" ? await packetize(report, "meshtastic") : null;
  const packets = loraPackets ? loraPackets.map(compactMeshtasticPacket) : await packetize(report, mode);
  if (requestId !== renderId) return;

  const order = $("reverse");
  order.disabled = packets.length < 2;
  const shown = order.checked && !order.disabled ? packets.slice().reverse() : packets;
  if (report.manual) {
    $("source").replaceChildren("入力された生データをこのブラウザ内で復号しました。仕様: ",
      link("https://qzss.go.jp/technical/download/ps-is-qzss.html","QZSSユーザインターフェース仕様書"));
    $("receive-note").textContent = "受信時刻は表示例として、入力時の現在時刻をJSTで表示しています。";
  } else {
    $("source").replaceChildren(link(report.url,"公式試験資料"), " ・ ", report.archive
      ? "MT44の衛星時刻は配信記録で確認できます" : "MT43は原報の発表時刻をJSTで表示");
    $("receive-note").textContent = "端末画面のノード名と受信時刻は表示例です。受信時刻にはアーカイブの記録時刻を使っています。";
  }
  const formatNotes = {
    meshtastic:"従来の簡潔な本文形式です。端末プレビューと送信本文に反映します。",
    azarashi:"Azarashiの出力をそのまま使い、200バイト上限を超える場合は分割番号なしで改行位置で分割します。",
    "no-newlines":"LoRaで送受信する独自表記版をもとに空行を省き、改行区切りの地域を「・」区切りにして最低限の改行に整形します。",
    english:"独自表記版と同じ構成・分割ルールで英語表記に変換します（未収録の固有地名や南海トラフ原文は日本語のまま残ります）。"
  };
  $("format-note").textContent = formatNotes[mode];
  const byteSummary = !packets.length
    ? "全ページが揃うまでMesh送信を保留"
    : loraPackets
      ? "Mesh " + loraPackets.length + "通 ・ 送信 " + loraPackets.map(bytes).join(" / ") + " バイト（各通最大200） ・ 整形後 " + packets.map(bytes).join(" / ") + " バイト"
      : "Mesh " + packets.length + "通 ・ " + packets.map(bytes).join(" / ") + " バイト（各通最大200）";
  $("summary").replaceChildren(element("strong","",selectedFormat.header),
    element("span","",byteSummary),
    element("span","",report.manual ? "入力電文 " + report.rx + "件" : report.satellitePages ? "衛星ページ " + report.group : "衛星別の配信記録 " + report.rx + "件"));
  renderDevice("phone",390,420,shown,report);
  renderDeckPro(shown,report);
  renderDevice("deck",320,240,shown,report);
  renderDevice("pager",480,222,shown,report);
  renderDevice("watch-ultra",410,502,shown,report);
  renderDevice("watch-s3-plus",240,240,shown,report);
  $("payloads").replaceChildren(...packets.map(text => element("pre","payload",text)));
  renderOriginal(report);
  $("coordinates").replaceChildren();
  for (const area of report.areas || []) {
    const row = element("p","",area.label + " ");
    row.append(link("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(area.coord),area.coord));
    $("coordinates").append(row);
  }
}
async function verify() {
  for (const report of archiveScenarios) {
    const packets = await packetize(report);
    if (report.data.complete === false && packets.length) throw new Error("Incomplete satellite report was split");
    const header = heading(report);
    const split = packets.length > 1;
    const firstBody = split ? packets[0].slice(header.length + bodySeparator.length) : "";
    const id = split ? /^\(([0-9A-F]{4}) 1\/\d+\)\n/.exec(firstBody)?.[1] : null;
    if (split && !id) throw new Error("Missing fragment ID");
    const body = packets.map((packet, index) => {
      const prefix = split ? fragmentPrefix(header, "(" + id + " " + (index + 1) + "/" + packets.length + ")", index === 0)
        : header + (report.blocks.length ? bodySeparator : "");
      if (bytes(packet) > limit || !packet.startsWith(prefix)) throw new Error("Invalid packet");
      return packet.slice(prefix.length).replaceAll("\n", "");
    });
    const expected = report.blocks.join("").replaceAll("\n", "");
    if (body.join("") !== expected)
      throw new Error("Packet content changed for " + report.kind + " " + report.title +
        " (" + body.join("").length + "/" + expected.length + " characters)");
  }
  for (const run of snapshots) {
    const decoded = archiveScenarios.filter(report => report.kind === run.kind);
    const frameCount = decoded.reduce((count, report) => count + (report.satellitePages ?? 1), 0);
    if (frameCount !== run.distinct) throw new Error("Archive report count mismatch");
  }
  if (archiveScenarios.reduce((count, report) => count + report.packets.length, 0) !== observations) throw new Error("Archive frame count mismatch");
  document.documentElement.dataset.verified = "true";
}
function showError(error) {
  $("summary").textContent = "表示できませんでした。 " + error.message;
}
function parseRawFrames(input) {
  const parts = input.trim().split(/\s+/u);
  if (!input.trim()) throw new Error("生データを入力してください。");
  if (parts.every(part => /^[0-9a-f]{64}$/iu.test(part))) return parts.map(part => part.toUpperCase());
  if (!parts.every(part => /^[0-9a-f]{2}$/iu.test(part)))
    throw new Error("16進2桁のバイト32個（空白区切り）または64桁の16進数で入力してください。");
  if (parts.length % 32 !== 0)
    throw new Error("バイト数が32の倍数ではありません。1電文につき32バイト必要です。");
  return Array.from({length:parts.length / 32}, (_, index) => parts.slice(index * 32, index * 32 + 32).join("").toUpperCase());
}
function decodeRawFrames(frames) {
  const received = new Date().toISOString();
  const receivedLabel = jst(received);
  const uniqueReports = new Map();
  frames.forEach((raw, index) => {
    let decoded;
    try {
      decoded = decodeQzss(raw, received);
    } catch (error) {
      throw new Error((index + 1) + "通目: " + error.message);
    }
    if (!uniqueReports.has(decoded.key)) {
      const report = {
        ...formatQzss(decoded, received), kind:"MT" + decoded.mt, cat:decoded.cat, day:received.slice(0,10),
        received:receivedLabel, archive:decoded.mt === 44, key:decoded.key, raw, url:"",
        data:decoded.data, packets:[], rx:0, manual:true
      };
      uniqueReports.set(decoded.key, report);
    }
    const report = uniqueReports.get(decoded.key);
    report.packets.push([receivedLabel, "手入力", raw, decoded.data.page?.number]);
    report.rx++;
  });
  return assembleNankai(uniqueReports.values());
}
$("raw-form").addEventListener("submit", event => {
  event.preventDefault();
  $("raw-error").textContent = "";
  try {
    const frames = parseRawFrames($("raw-data").value);
    const reports = decodeRawFrames(frames);
    if (!reports.length) throw new Error("災危通報の電文がありません。");
    scenarios = [...reports, ...archiveScenarios];
    searchable = scenarios.map(report => [report.kind, report.time, report.title, report.status, report.group, ...report.blocks]
      .join(" ").normalize("NFKC").toLowerCase());
    $("kind").value = "";
    $("search").value = "";
    activeReport = 0;
    filterReports();
  } catch (error) {
    $("raw-error").textContent = error.message;
  }
});
reportList.addEventListener("click", event => {
  const button = event.target.closest(".report-row");
  if (button) selectReport(Number(button.dataset.index));
});
reportList.addEventListener("keydown", event => {
  const item = event.target.closest("li");
  if (!item) return;
  const next = {
    ArrowDown:item.nextElementSibling, ArrowUp:item.previousElementSibling,
    Home:reportList.firstElementChild, End:reportList.lastElementChild
  }[event.key];
  if (!next) return;
  event.preventDefault();
  const button = next.querySelector("button");
  selectReport(Number(button.dataset.index));
  button.focus();
});
$("format").addEventListener("change", () => render().catch(showError));
$("reverse").addEventListener("change", () => render().catch(showError));
$("kind").addEventListener("change", filterReports);
$("search").addEventListener("input", filterReports);
filterReports();
verify().catch(showError);

