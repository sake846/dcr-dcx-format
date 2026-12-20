"use strict";

// Bit positions are zero-based in transmission order (IS-QZSS DCR-017 and DCX-004).
function readL1s(hex) {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error("L1S電文は32バイト必要です");
  const frame = BigInt("0x" + hex);
  const bits = (offset, length) => Number(frame >> BigInt(256 - offset - length) & ((1n << BigInt(length)) - 1n));
  if (![0x53, 0x9a, 0xc6].includes(bits(0, 8))) throw new Error("L1Sプリアンブルが不正です");
  let crc = 0;
  for (let bit = 0; bit < 226; bit++) {
    const feedback = (crc >> 23) ^ bits(bit, 1);
    crc = ((crc << 1) & 0xffffff) ^ (feedback ? 0x864cfb : 0);
  }
  if (crc !== bits(226, 24)) throw new Error("L1SのCRCが一致しません");
  const mt = bits(8, 6);
  if (mt !== 43 && mt !== 44) throw new Error("災危通報の電文ではありません");
  // Exclude preamble, DCX satellite designator, reserved bits, CRC and archive padding.
  const normalized = (frame >> 36n) & ((1n << BigInt(mt === 43 ? 206 : 196)) - 1n);
  const key = mt + ":" + normalized.toString(16).padStart(mt === 43 ? 52 : 49, "0");
  return {mt, bits, key};
}

const number = (value, unit) => ({status:"valid", value, ...(unit ? {unit} : {})});
const codeValue = (table, code, status = "valid") => {
  const labels = qzssLabels[table]?.[code];
  return {status, code:String(code), table, ...(labels ? {labels} : {})};
};
const label = field => field?.labels?.ja || field?.labels?.en ||
  (field?.code != null ? "コード " + field.code : String(field?.value ?? ""));
const timeValue = (time, source) => ({status:time ? "valid" : "special", value:time?.toISOString(), precision:"minute", source});
const jst = time => time ? new Date(new Date(time).getTime()+9*3600000).toISOString().slice(5,16).replace("-","/").replace("T"," ") : "";
const indices = count => Array.from({length:count}, (_, i) => i);

function nearestUtc(reference, month, day, hour, minute) {
  if (day<1 || day>31 || hour>23 || minute>59 || (month!=null && (month<1 || month>12))) return undefined;
  const base = new Date(reference);
  const fixedMonth = month != null;
  const candidates = [-1,0,1].map(step => {
    const year = base.getUTCFullYear() + (fixedMonth ? step : 0);
    const monthIndex = fixedMonth ? month-1 : base.getUTCMonth()+step;
    const candidate = new Date(Date.UTC(year,monthIndex,day,hour,minute));
    return candidate.getUTCDate()===day ? candidate : null;
  }).filter(Boolean);
  return candidates.sort((a,b) => Math.abs(a-base)-Math.abs(b-base))[0];
}

function decodeDcr(bits, received) {
  const cat = bits(17,4);
  const field = (table, bit, width) => codeValue("qzss.dcr."+table,bits(bit,width));
  const time = {month:bits(21,4),day:bits(25,5),hour:bits(30,5),minute:bits(35,6)};
  const issued = nearestUtc(received,time.month,time.day,time.hour,time.minute);
  const data = {version:number(bits(214,6)),report_time:timeValue(issued,time),
    report_classification:field("report_classification",14,3),disaster_category:field("disaster_category",17,4),
    information_type:field("information_type",41,2)};
  function eventTime(bit) {
    const source = {day:bits(bit,5),hour:bits(bit+5,5),minute:bits(bit+10,6)};
    return timeValue(nearestUtc(issued??received,null,source.day,source.hour,source.minute),source);
  }
  const notifications = () => indices(3).map(i => field("notification_on_disaster_prevention",53+i*9,9)).filter(item => item.code!=="0");
  const hasRegion = row => row.region.code!=="0";
  switch (cat) {
    case 1:
    case 2: {
      data.depth = field("depth_of_hypocenter",96,9);
      data.depth.value = bits(96,9);
      data.depth.unit = "km";
      data.magnitude = field(cat===1 ? "eew_magnitude" : "hypocenter_magnitude",105,7);
      data.magnitude.value = bits(105,7)/10;
      data.epicenter = field("epicenter_and_hypocenter",112,10);
      data.occurrence_time = eventTime(80);
      data.notifications = notifications();
      if (cat===1) {
        data.intensity_lower = field("seismic_intensity_lower_limit",122,4);
        data.intensity_upper = field("seismic_intensity_upper_limit",126,4);
        data.long_period_ground_motion_lower = field("long_period_ground_motion_lower_limit",47,3);
        data.long_period_ground_motion_upper = field("long_period_ground_motion_upper_limit",50,3);
        data.target_regions = indices(80).filter(i => bits(130+i,1)).map(i => codeValue("qzss.dcr.eew_forecast_region",i+1));
      } else {
        const source = {latitude_hemisphere:bits(122,1),latitude_degrees:bits(123,7),latitude_minutes:bits(130,6),latitude_seconds:bits(136,6),
          longitude_hemisphere:bits(142,1),longitude_degrees:bits(143,8),longitude_minutes:bits(151,6),longitude_seconds:bits(157,6)};
        const decimal = axis => (source[axis+"_hemisphere"] ? -1 : 1) *
          (source[axis+"_degrees"]+source[axis+"_minutes"]/60+source[axis+"_seconds"]/3600);
        data.position = {...number({latitude:decimal("latitude"),longitude:decimal("longitude")},"deg"),source};
      }
      break;
    }
    case 3:
      data.occurrence_time = eventTime(53);
      data.observations = indices(16).map(i => ({
        region:field("prefecture",72+i*9,6),intensity:field("seismic_intensity",69+i*9,3)
      })).filter(hasRegion);
      break;
    case 4:
      data.information_serial = field("information_serial_code",53,4);
      data.page = {number:bits(201,6),total:bits(207,6),
        content_hex:indices(18).map(i=>bits(57+i*8,8).toString(16).padStart(2,"0")).join("")};
      break;
    case 5:
      data.warning = field("tsunami_warning_code",80,4);
      data.notifications = notifications();
      data.forecasts = indices(5).map(i => {
        const bit = 84+i*26;
        const source = {day:bits(bit,1),hour:bits(bit+1,5),minute:bits(bit+6,6)};
        const base = issued??new Date(received);
        const arrival = source.hour<=23 && source.minute<=59 ? new Date(Date.UTC(
          base.getUTCFullYear(),base.getUTCMonth(),base.getUTCDate()+source.day,source.hour,source.minute)) : undefined;
        return {region:field("tsunami_forecast_region",bit+16,10),height:field("tsunami_height",bit+12,4),
          arrival:timeValue(arrival,source)};
      }).filter(hasRegion);
      break;
    case 6:
      data.tsunamigenic_potential = field("nwp_tsunamigenic_potential",53,3);
      data.forecasts = indices(5).map(i => {
        const bit = 56+i*28;
        const source = {day:bits(bit,1),hour:bits(bit+1,5),minute:bits(bit+6,6)};
        const base = issued??new Date(received);
        const arrival = source.hour<=23 && source.minute<=59 ? new Date(Date.UTC(
          base.getUTCFullYear(),base.getUTCMonth(),base.getUTCDate()+source.day,source.hour,source.minute)) : undefined;
        const rawHeight = bits(bit+12,9);
        const height = field("nwp_tsunami_height",bit+12,9);
        if (!height.labels && rawHeight >= 5 && rawHeight <= 507) {
          const m = (rawHeight * 0.1).toFixed(1) + "m";
          height.labels = {ja:m, en:m};
        }
        return {arrival:timeValue(arrival,source),height,
          region:field("nwp_tsunami_coastal_region",bit+21,7)};
      }).filter(hasRegion);
      data.target_regions = data.forecasts.map(item=>item.region);
      break;
    case 8:
    case 9:
      data.volcano = field("volcano_name",cat===8?76:71,12);
      data.activity_time = eventTime(53);
      if (cat===8) {
        data.warning = field("volcanic_warning_code",69,7);
        data.activity_time_ambiguity = field("ambiguity_of_activity_time",50,3);
        data.target_regions = indices(5).map(i=>field("local_government",88+i*23,23)).filter(region=>region.code!=="0");
      } else {
        data.warning_type = field("ash_fall_warning_type",69,2);
        data.forecasts = indices(4).map(i => ({
          region:field("local_government",89+i*29,23),elapsed_time:field("expected_ash_fall_time",83+i*29,3),
          warning:field("ash_fall_warning_code",86+i*29,3)
        })).filter(hasRegion);
      }
      break;
    case 10:
    case 11: {
      const weather = cat===10;
      if (weather) data.warning_state = field("weather_warning_state",53,3);
      const widths = weather ? [56,5,19,6] : [53,4,40,3];
      const [start, warningWidth, regionWidth, count] = widths;
      data.warnings = indices(count).map(i => {
        const bit = start+i*(warningWidth+regionWidth);
        return {warning:field(weather?"weather_related_disaster_sub_category":"flood_warning_level",bit,warningWidth),
          region:field(weather?"weather_forecast_region":"flood_forecast_region",bit+warningWidth,regionWidth)};
      }).filter(hasRegion);
      break;
    }
    case 12: {
      const source = {day:bits(53,5),hour:bits(58,5),minute:bits(63,6)};
      const reference = nearestUtc(issued??received,null,source.day,source.hour,source.minute);
      const latitudeSource = {hemisphere:bits(102,1),degrees:bits(103,7),minutes:bits(110,6),seconds:bits(116,6)};
      const longitudeSource = {hemisphere:bits(122,1),degrees:bits(123,8),minutes:bits(131,6),seconds:bits(137,6)};
      const decimal = value => (value.hemisphere ? -1 : 1) *
        (value.degrees + value.minutes/60 + value.seconds/3600);
      data.reference_time = timeValue(reference,source);
      data.reference_time_type = field("typhoon_reference_time_type",69,3);
      data.elapsed_hours = number(bits(80,7),"hour");
      data.typhoon_number = number(bits(87,7));
      data.scale_category = field("typhoon_scale_category",94,4);
      data.intensity_category = field("typhoon_intensity_category",98,4);
      data.position = {...number({latitude:decimal(latitudeSource),longitude:decimal(longitudeSource)}),
        source:{latitude:latitudeSource,longitude:longitudeSource}};
      data.central_pressure = number(bits(143,11),"hPa");
      data.maximum_wind_speed = number(bits(154,7),"m/s");
      data.maximum_gust_speed = number(bits(161,7),"m/s");
      break;
    }
    case 14:
      data.warnings = indices(8).map(i => {
        const bit = 53+i*19;
        return {warning:field("marine_warning_code",bit,5),region:field("marine_forecast_region",bit+5,14)};
      }).filter(hasRegion);
      break;
    default:
      // Unknown or reserved payload layouts are not guessed; the original frame remains available in the input details.
      data.unsupported_payload = {category_code:cat, note:"この災害種別の詳細項目は未対応。"};
  }
  return {cat,data};
}

const radii = [.216,.292,.395,.535,.723,.978,1.322,1.788,2.418,3.269,4.421,5.979,8.085,10.933,14.784,19.992,
  27.035,36.559,49.439,66.855,90.407,122.255,165.324,223.564,302.322,408.824,552.846,747.603,1010.970,1367.116,1848.727,2500];

function decodeDcx(bits, received) {
  const a = (table,bit,width,status) => codeValue("camf."+table,bits(bit,width),status);
  const ex = (table,value) => codeValue("qzss.dcx."+table,value);
  const provider = bits(35,5);
  const countryCode = bits(26,9);
  const hazard = bits(40,7);
  const onsetWeek = bits(49,1);
  const onsetMinute = bits(50,14);
  const base = new Date(received);
  const monday = base.getUTCDate() - (base.getUTCDay()+6)%7;
  const onset = onsetMinute && onsetMinute<=10080 ? new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),
    monday+onsetWeek*7,0,onsetMinute-1)) : undefined;
  const guidance = bits(70,10);
  const data = {version:number(bits(214,6)),message_type:a("a1_message_type",24,2),country:a("a2_country_region_name",26,9),
    provider:a("a3_provider_identifier.country_111",35,5),hazard:{type:a("a4_hazard_type",40,7),
      category:a("a4_hazard_category",40,7),definition:a("a4_hazard_definition",40,7)},
    severity:a("a5_severity",47,2,bits(47,2)? "valid":"special"),
    duration:a("a8_hazard_duration",64,2,bits(64,2)? "valid":"special"),
    onset:timeValue(onset,{week:onsetWeek,minute_of_week:onsetMinute}),
    instruction:{library:a("a9_type_of_library",66,1),library_version:a("a10_library_version",67,3),
      content:codeValue("camf.a11_instruction_library.country_"+countryCode+".version_"+bits(67,3),guidance,
        countryCode===111 ? (guidance?"valid":"special") : "unsupported")}};
  // MT44 target-area fields are country/provider specific, so unknown layouts must not be treated as a location.
  if (countryCode!==111 || provider<1 || provider>4) {
    data.target_area_status = {status:"unsupported",country_code:countryCode,provider_code:provider};
    return {cat:hazard,data};
  }
  const jAlert = provider===2 || provider===3;
  if (jAlert) {
    const towns = bits(146,1);
    const regions = towns ? indices(4).map(i=>bits(147+i*16,16)).filter(Boolean)
      : indices(47).filter(i=>bits(193-i,1)).map(i=>i+1);
    data.target_regions = regions.map(value=>ex(towns ? "ex1_target_area_code" : "ex9_target_area_code_list",value));
    return {cat:hazard,data};
  }
  const municipality = bits(146,16);
  if (municipality) data.target_regions = [ex("ex1_target_area_code",municipality)];
  function area(extra) {
    const [lat,lon,major,minor,azimuth] = extra
      ? [bits(163,17),bits(180,17),bits(197,5),bits(202,5),bits(207,7)]
      : [bits(80,16),bits(96,17),bits(113,5),bits(118,5),bits(123,6)];
    if (!(lat||lon||major||minor||azimuth)) return undefined;
    const source = {centre_latitude:lat,centre_longitude:lon,semi_major_axis:major,semi_minor_axis:minor,azimuth};
    const latitude = -90+lat*180/(extra ? 131071 : 65535);
    let longitude = extra ? 45+lon*180/131071 : -180+lon*360/131071;
    if (longitude>180) longitude-=360;
    return {source,latitude,longitude,major:radii[major],minor:radii[minor],angle:-90+azimuth*180/(extra ? 128 : 64)};
  }
  function description(item) {
    return {...number({centre:{latitude_deg:Number(item.latitude.toFixed(6)),longitude_deg:Number(item.longitude.toFixed(6))},
      semi_major_axis_km:Number(item.major.toFixed(6)),semi_minor_axis_km:Number(item.minor.toFixed(6)),azimuth_deg:item.angle}),
      source:item.source};
  }
  const main = area(false);
  if (main) {
    data.main_ellipse=description(main);
    const settings = bits(129,2);
    data.specific_settings={type:a("a17_type_of_specific_settings",129,2)};
    if (settings===0) {
      const [lat,lon,major,minor]=indices(4).map(i=>bits(131+i*3,3));
      const radius = (index, factor) => radii[index]-(radii[index]-(radii[index-1]??0))*factor/8;
      const latRefinement = [0,.000343,.000687,.001030,.001373,.001717,.002060,.002403];
      data.specific_settings.refined_ellipse=description({
        latitude:main.latitude+latRefinement[lat],longitude:main.longitude+lon*360/(131071*8),
        major:radius(main.source.semi_major_axis,major),minor:radius(main.source.semi_minor_axis,minor),angle:main.angle,
        source:{centre_latitude:lat,centre_longitude:lon,semi_major_axis:major,semi_minor_axis:minor,azimuth:main.source.azimuth}
      });
    }
  }
  const extra = provider===4 && area(true);
  if (extra) data.evacuation={direction:ex("ex2_evacuate_direction_type",bits(162,1)),ellipse:description(extra)};
  return {cat:hazard,data};
}

function decodeQzss(hex, received) {
  const {mt,bits,key} = readL1s(hex);
  return {mt,key,...(mt===43 ? decodeDcr(bits,received) : decodeDcx(bits,received))};
}

function groupByLabel(items, key, sep = " ", regionSep = "・") {
  const groups = new Map();
  for (const item of items) {
    const name = key(item);
    if (!groups.has(name)) groups.set(name,new Set());
    groups.get(name).add(label(item.region));
  }
  return Array.from(groups,([title,regions])=>title+sep+Array.from(regions).join(regionSep));
}

function warningRegionGroups(items) {
  const groups = new Map();
  for (const item of items) {
    const code=item.warning.code;
    if (!groups.has(code)) groups.set(code,{code,name:label(item.warning),regions:new Set()});
    groups.get(code).regions.add(label(item.region));
  }
  return [...groups.values()].map(group=>({...group,regions:[...group.regions]}));
}

function regionalLines(heading, regions) {
  return heading+"\n"+regions.join("\n");
}

function weatherEmoji(code) {
  return ({
    "1":"⛄", "4":"⛄",
    "2":"🌧", "7":"🌧", "21":"🌧",
    "3":"💨",
    "5":"🌊", "6":"🌊",
    "22":"🌪",
    "23":"🏔",
    "31":"🚨"
  })[code] || "🚨";
}

function marineEmoji(code) {
  return ({"0":"☀","10":"⛄","11":"🌫","12":"🌊","20":"💨","21":"💨","22":"💨","23":"🌀","31":"🚨"})[code] || "🚨";
}

function dcrInformationStatus(cat, code) {
  const value = Number(code);
  if (cat === 6) return value === 0 ? "発表" : "";
  if (cat === 14) return ({0:"発表",1:"訂正"})[value] ?? "";
  if ([1,2,3,4,5].includes(cat)) return ({0:"発表",2:"取消"})[value] ?? "";
  if (cat === 8 || [9,10,11,12].includes(cat)) return ({0:"発表",1:"訂正",2:"取消"})[value] ?? "";
  return ({0:"発表",1:"訂正",2:"取消"})[value] ?? "";
}

function dcxInformationStatus(data) {
  const provider = Number(data.provider.code);
  const instruction = Number(data.instruction.content.code);
  const hazard = Number(data.hazard.type.code);
  const jAlert = Number(data.country.code) === 111 && (provider === 2 || provider === 3);
  const test = data.message_type.code === "0" || hazard === 13 || hazard === 113 || instruction === 126 ||
    (jAlert && instruction === 136);
  const allClear = jAlert && [129,130,131,135].includes(instruction);
  const cancelled = data.message_type.code === "3";
  const cleared = allClear || cancelled;
  const status = test ? "試験" : allClear ? "避難解除" : cancelled ? (jAlert ? "誤報取消" : "解除") :
    data.message_type.code === "2" ? "更新" : "警報";
  return {status,test,cleared,jAlert};
}

function unique(items) {
  return [...new Set(items.filter(Boolean))];
}

const conciseNotifications = {
  "101":"若干の海面変動のおそれ。",
  "102":"若干の海面変動のおそれ（被害の心配なし）。",
  "103":"しばらく海面変動が続く見込み。",
  "104":"海面変動が続く見込み。海水浴・磯釣り等に注意。",
  "105":"海面変動が続く見込み。磯釣り等に注意。",
  "107":"大津波警報・津波警報・注意報の発表なし。",
  "109":"満潮と重なるとより高くなる。厳重警戒。",
  "110":"満潮と重なるとより高くなる。十分注意。",
  "111":"観測値より高い津波が到達のおそれ。",
  "112":"津波がさらに高くなるおそれ。",
  "113":"沖合観測に基づく沿岸では既に到達と推定。",
  "114":"最大波まで数時間以上かかる場合あり。",
  "115":"沖合観測値のため沿岸ではさらに高くなる。",
  "121":"＜大津波警報＞甚大被害発生。直ちに避難、解除まで離れない。繰り返し襲来。",
  "122":"＜津波警報＞被害発生。直ちに高台等へ避難、解除まで離れない。繰り返し襲来。",
  "123":"＜津波注意報＞海・海岸は危険。直ちに海から離れ、解除まで入水・接近禁止。",
  "124":"＜津波予報＞若干の海面変動予想（被害の心配なし）。",
  "131":"直ちに避難、解除まで離れない。到達予想より数時間後に最大となる場合あり。",
  "132":"場所により予想より高い津波のおそれ。",
  "141":"東日本大震災クラスの津波が襲来。",
  "142":"沖合の高波観測で大津波・津波警報へ切替。",
  "143":"沖合の高波観測で大津波・津波警報を更新。",
  "144":"沖合の高波観測で大津波警報へ切替。",
  "145":"沖合の高波観測で大津波警報を更新。",
  "146":"沖合の高波観測で津波警報へ切替。",
  "147":"沖合の高波観測で津波警報を更新。",
  "148":"沖合の高波観測で津波の高さ予想を更新。",
  "149":"直ちに避難。",
  "150":"南海トラフ地震臨時情報を発表中。",
  "201":"強い揺れに警戒。",
  "211":"津波警報・注意報を発表中。",
  "212":"日本沿岸で若干の海面変動のおそれ（被害の心配なし）。",
  "213":"海面変動が続く見込み。海水浴・磯釣り等に注意。",
  "214":"海面変動が続く見込み。磯釣り等に注意。",
  "215":"津波の心配なし。",
  "216":"震源が海底なら津波のおそれ。",
  "217":"今後の情報に注意。",
  "221":"太平洋広域で津波のおそれ。",
  "222":"太平洋で津波のおそれ。",
  "223":"北西太平洋で津波のおそれ。",
  "224":"インド洋広域で津波のおそれ。",
  "225":"インド洋で津波のおそれ。",
  "226":"震源近傍で津波のおそれ。",
  "227":"震源近傍で小さな津波のおそれ（被害の心配なし）。",
  "228":"海域の浅い地震のため津波のおそれ。",
  "229":"日本への津波有無を調査中。",
  "230":"日本への津波影響なし。",
  "241":"緊急地震速報を発表中。",
  "242":"緊急地震速報を発表中（最大震度2）。",
  "243":"緊急地震速報を発表中（最大震度1）。",
  "244":"緊急地震速報を発表中（震度1以上未観測）。",
  "245":"緊急地震速報を発表したが強い揺れは未観測。",
  "256":"震源要素を訂正。",
  "500":"その他の防災上の留意事項。"
};

const conciseNwpPotentials = {
  "0":"津波の可能性なし。",
  "1":"広域で破壊的な津波のおそれ。",
  "2":"地域的に破壊的な津波のおそれ。",
  "3":"震源近傍で局地的な破壊的津波のおそれ。",
  "4":"局地的な破壊的津波の可能性はごく小。"
};

const conciseDcxInstructions = {
  "1":"直ちに命を守る最善の行動を。",
  "127":"直ちに命を守る最善の行動を。",
  "128":"ミサイル発射。建物内か地下へ避難。",
  "129":"ミサイル通過。不審物に近づかず警察・消防へ通報。",
  "130":"ミサイルは海に落下。不審物に注意。",
  "131":"ミサイルは日本へ飛来しない見込み。",
  "132":"周辺に落下のおそれ。直ちに建物内か地下へ避難。",
  "133":"ミサイル迎撃。破片落下のおそれ。屋内へ避難。",
  "134":"周辺にミサイル落下。続報に注意し屋内へ避難。",
  "135":"ミサイルは日本へ落下しない見込み。",
  "255":"直ちに命を守る最善の行動を。",
  "256":"その場で待機。",
  "257":"頑丈な建物内・下で待機。",
  "258":"3階以上で待機。",
  "259":"地下で待機。",
  "260":"山で待機。",
  "261":"水辺で待機。",
  "262":"化学物質を扱う建物で待機。",
  "263":"崖など崩れやすい場所で待機。",
  "512":"速やかに移動。",
  "513":"頑丈な建物内・下へ移動。",
  "514":"3階以上へ移動。",
  "515":"地下へ移動。",
  "516":"山へ移動。",
  "517":"水辺へ移動。",
  "518":"化学物質を扱う建物へ移動。",
  "519":"崖など崩れやすい場所へ移動。",
  "768":"接近禁止。",
  "769":"頑丈な建物内・下に接近禁止。",
  "770":"3階以上に接近禁止。",
  "771":"地下に接近禁止。",
  "772":"山に接近禁止。",
  "773":"水辺に接近禁止。",
  "774":"化学物質を扱う建物に接近禁止。",
  "775":"崖など崩れやすい場所に接近禁止。"
};

function notificationLines(items) {
  return unique((items ?? []).map(item => (conciseNotifications[item.code] ?? label(item)).trim()).filter(Boolean));
}

function tsunamiNotificationLines(items) {
  return notificationLines(items);
}

function dcxInstructionLines(data) {
  const code = data.instruction?.content?.code;
  const useConcise = Number(data.country?.code) === 111 && Number(data.instruction?.library?.code) === 1 && Number(data.instruction?.library_version?.code) === 0;
  const text = ((useConcise ? conciseDcxInstructions[code] : undefined) ?? label(data.instruction.content)).trim();
  return text ? [text] : [];
}

function formatQzss(decoded, received) {
  const {mt,cat,data} = decoded;
  const archive = mt===44;
  const time = jst(archive ? received : data.report_time.value);
  const blocks = [], areas = [], targetTexts = new Set(), instructionTexts = new Set(), gapBeforeTexts = new Set();
  const addInstructions = lines => {
    for (const text of lines) {
      blocks.push(text);
      instructionTexts.add(text);
    }
  };
  const addGapItems = lines => {
    for (const text of lines) {
      blocks.push(text);
      gapBeforeTexts.add(text);
    }
  };
  const regions = unique((data.target_regions??[]).map(label));
  const newlineRegions = (!archive && cat===8) || (archive && data.target_regions?.[0]?.table==="qzss.dcx.ex1_target_area_code");
  const target = () => {
    if (!regions.length) return;
    const text = regions.length===47 ? "全国" : regions.join(newlineRegions ? "\n" : "・");
    blocks.push(text);
    targetTexts.add(text);
  };
  function centre(name, latitude, longitude) {
    const coord = latitude.toFixed(6)+","+longitude.toFixed(6);
    blocks.push(name+" "+coord);
    areas.push({label:name,coord});
  }
  if (archive) {
    const provider = Number(data.provider.code);
    const group = Number(data.country.code)===111 ? ({1:"Lアラート",2:"Jアラート・消防庁",3:"Jアラート・関係省庁",4:"自治体"})[provider] : undefined;
    const state = dcxInformationStatus(data);
    const instruction = data.instruction.content;
    if (instruction.status!=="unsupported" && !["0","126","136"].includes(instruction.code)) addInstructions(dcxInstructionLines(data));
    if (data.evacuation) blocks.push(data.evacuation.direction.code==="1" ? "追加範囲へ移動。" : "追加範囲から離れる。");
    if (data.target_area_status) blocks.push("対象範囲は未対応（国コード "+data.target_area_status.country_code+"／配信元 "+data.target_area_status.provider_code+"）。元電文を確認。");
    if (data.specific_settings && !data.specific_settings.refined_ellipse) blocks.push("楕円補正コード "+data.specific_settings.type.code+" は未対応（中心座標は基本値）。");
    target();
    if (!state.test && !state.cleared && !state.jAlert) {
      const severity = ["","中程度","重大","極めて重大"][Number(data.severity.code)];
      if (severity) blocks.push("重大度 "+severity);
    }
    if (data.onset.value) blocks.push("発生見込み "+jst(data.onset.value));
    const duration = ["","〜6時間","6時間〜12時間","12時間〜24時間"][Number(data.duration.code)];
    if (duration) blocks.push("継続見込み "+duration);
    function ellipse(name, item) {
      if (!item) return;
      const {centre:point,semi_major_axis_km:major,semi_minor_axis_km:minor,azimuth_deg:angle} = item.value;
      centre(name,point.latitude_deg,point.longitude_deg);
      blocks.push("長半径 "+major+"km／短半径 "+minor+"km／方位 "+angle+"°（東基準）");
    }
    ellipse("主範囲中心",data.specific_settings?.refined_ellipse??data.main_ellipse);
    ellipse("追加範囲中心",data.evacuation?.ellipse);
    return {time,title:qzssHazardNames[cat]??"災害情報 コード "+cat,group,status:state.status,blocks:unique(blocks),targetBlocks:[...targetTexts],instructionBlocks:[...instructionTexts],areas};
  }

  let title = {1:"緊急地震速報",2:"地震情報（震源）",3:"地震情報（震度）",4:"南海トラフ地震臨時情報",5:"津波情報",8:"火山情報",
    6:"北西太平洋津波情報",9:"降灰予報",10:"気象情報",11:"洪水情報",12:"台風情報",14:"海洋情報"}[cat];
  const itStatus = dcrInformationStatus(cat,data.information_type.code);
  let status = itStatus;
  if (!title) title="MT43 災害情報（コード "+cat+"）";
  if (cat===5) {
    const cleared = data.warning.code==="2" || status==="取消";
    const warningLabel = label(data.warning);
    if (warningLabel) title = "津波情報（"+warningLabel+"）";
    const notes = cleared ? (data.notifications ?? []).filter(item => item.code === "103") : data.notifications;
    addInstructions(tsunamiNotificationLines(notes));
    const forecastRegions = unique(data.forecasts.map(item=>label(item.region)));
    if (cleared) {
      if (forecastRegions.length) {
        const text = "☀ 警報解除\n"+forecastRegions.join("\n");
        blocks.push(text);
        targetTexts.add(text);
      }
    } else {
      const forecast = item => "🌊 到達 "+(jst(item.arrival.value).slice(6)||"不明")+"／高さ "+label(item.height);
      addGapItems(groupByLabel(data.forecasts,forecast,"\n","\n"));
    }
  } else if (cat===6) {
    const potential = conciseNwpPotentials[data.tsunamigenic_potential.code];
    if (potential) blocks.push(potential);
    else if (label(data.tsunamigenic_potential)) blocks.push("津波発生可能性 "+label(data.tsunamigenic_potential));
    const forecast = item => "🌊 到達予想 "+(item.arrival.value ? jst(item.arrival.value).slice(6) : "時刻不明")+"／津波高 "+label(item.height);
    addGapItems(groupByLabel(data.forecasts,forecast,"\n","\n"));
  } else if (cat===12) {
    if (status==="取消") {
      title += "（解除）";
      blocks.push("解除");
    } else {
      if (data.typhoon_number.value) blocks.push("🌀 台風第"+String(data.typhoon_number.value).padStart(2,"0")+"号");
      if (data.reference_time.value) blocks.push("基準時刻 "+jst(data.reference_time.value)+"（"+label(data.reference_time_type)+"）");
      if (data.elapsed_hours.value) blocks.push("基準時刻から"+data.elapsed_hours.value+"時間後");
      if (data.scale_category.code!=="0") blocks.push("大きさ "+label(data.scale_category));
      if (data.intensity_category.code!=="0") blocks.push("強さ "+label(data.intensity_category));
      if (data.central_pressure.value) blocks.push("中心気圧 "+data.central_pressure.value+"hPa");
      if (data.maximum_wind_speed.value) blocks.push("最大風速 "+data.maximum_wind_speed.value+"m/s");
      if (data.maximum_gust_speed.value) blocks.push("最大瞬間風速 "+data.maximum_gust_speed.value+"m/s");
      if (data.typhoon_number.value) centre("台風中心",data.position.value.latitude,data.position.value.longitude);
    }
  } else if (cat===14) {
    const cleared = data.warnings.length>0 && data.warnings.every(item=>item.warning.code==="0");
    if (cleared) {
      status="解除";
      title += "（解除）";
      for (const group of warningRegionGroups(data.warnings))
        addGapItems([regionalLines("☀ 警報解除",group.regions)]);
    } else {
      for (const group of warningRegionGroups(data.warnings))
        addGapItems([regionalLines(marineEmoji(group.code)+" "+(group.code==="0"?"警報解除":group.name),group.regions)]);
    }
  } else {
    addInstructions(notificationLines(data.notifications));
  }
  if (![5,6,14].includes(cat)) target();
  if (cat===1 || cat===2) {
    blocks.push("震源 "+label(data.epicenter),"規模 M"+label(data.magnitude)+" / 深さ "+label(data.depth));
  }
  if (cat===1) {
    const lower = label(data.intensity_lower);
    const upper = label(data.intensity_upper);
    const lowerText = lower.startsWith("震度") ? "震度 "+lower.slice(2) : lower;
    const upperShort = upper.replace(/^震度/u, "");
    const intensityRange = !upper ? lowerText
      : data.intensity_upper?.code === "11" || upper === "〜程度以上" ? lowerText + "以上"
      : upper.startsWith("〜") ? lowerText + upper : lowerText + "〜" + upperShort;
    const lpgmLower = label(data.long_period_ground_motion_lower);
    const lpgmUpper = label(data.long_period_ground_motion_upper);
    blocks.push(intensityRange);
    if (data.long_period_ground_motion_lower?.code !== "0" && lpgmLower && lpgmLower !== "該当情報なし") {
      const lpgmLowerText = lpgmLower.startsWith("長周期地震動階級") ? "長周期地震動階級 "+lpgmLower.slice(8) : lpgmLower;
      const lpgmUpperShort = lpgmUpper.replace(/^長周期地震動階級/u, "");
      const hasUpper = data.long_period_ground_motion_upper?.code !== "0" && lpgmUpper && lpgmUpper !== "該当情報なし";
      const lpgmRange = !hasUpper ? lpgmLowerText
        : data.long_period_ground_motion_upper?.code === "6" || lpgmUpper === "〜程度以上" ? lpgmLowerText + "以上"
        : lpgmUpper.startsWith("〜") ? lpgmLowerText + lpgmUpper : lpgmLowerText + "〜" + lpgmUpperShort;
      blocks.push(lpgmRange);
    }
  }
  if (data.observations) blocks.push(...groupByLabel(data.observations,item=>"震度"+label(item.intensity)));
  if (data.occurrence_time?.value) {
    const occText = "発生 "+jst(data.occurrence_time.value);
    blocks.push(occText);
    if (cat===3) gapBeforeTexts.add(occText);
  }
  if (data.position && cat!==12) centre("震源座標",data.position.value.latitude,data.position.value.longitude);
  if (cat===8) blocks.unshift("🌋 "+label(data.volcano)+" "+label(data.warning));
  if (cat===9) {
    if (label(data.warning_type)) title+="（"+label(data.warning_type)+"）";
    addGapItems(groupByLabel(data.forecasts,item=>"🌋 "+label(item.elapsed_time)+"後 "+label(item.warning),"\n","\n"));
  }
  if (data.activity_time?.value) {
    blocks.push(label(data.volcano)+" 活動 "+jst(data.activity_time.value));
  }
  if (data.warnings) {
    if (cat!==14) {
      if (cat===10) {
        const cleared=data.warning_state.code==="2";
        for (const group of warningRegionGroups(data.warnings)) {
          const heading=cleared ? "☀ 警報解除 "+group.name : weatherEmoji(group.code)+" "+group.name;
          addGapItems([regionalLines(heading,group.regions)]);
        }
      } else if (cat===11) {
        for (const group of warningRegionGroups(data.warnings)) {
          const prefix = group.code==="1" ? "☀ " : ["2","3","4"].includes(group.code) ? "🌊 " : "🚨 ";
          addGapItems([regionalLines(prefix+(group.code==="1" ? "警報解除" : group.name),group.regions)]);
        }
      } else {
        for (const group of warningRegionGroups(data.warnings))
          addGapItems([regionalLines(group.name,group.regions)]);
      }
    }
    if (cat===10 && data.warning_state?.code==="2") title+="（解除）";
    if (cat===11 && data.warnings.length && data.warnings.every(item=>item.warning.code==="1")) title+="（解除）";
  }
  if (data.unsupported_payload) blocks.push(data.unsupported_payload.note);
  if (data.page && label(data.information_serial)) {
    title+="（"+label(data.information_serial)+"）";
  }
  if (itStatus && itStatus!=="発表" && !(itStatus==="取消" && title.includes("（解除）"))) title+="（"+itStatus+"）";
  return {time,title,status,blocks:unique(blocks),targetBlocks:[...targetTexts],instructionBlocks:[...instructionTexts],gapBeforeBlocks:[...gapBeforeTexts],areas};
}

function l1sText(hex) {
  return Uint8Array.from(hex.match(/../g)??[],byte=>parseInt(byte,16));
}

function assembleNankai(reports) {
  const groups = new Map();
  for (const report of reports) {
    const data = report.data;
    const key = data.page ? [
      "nankai", data.report_time.value, data.report_classification.code,
      data.information_type.code, data.information_serial.code
    ].join(":") : report.key;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(report);
  }
  return Array.from(groups.values(), entries => {
    const first = entries[0];
    if (!first.data.page) return first;

    const {page, ...common} = first.data;
    const byPage = entries.slice().sort((a, b) => a.data.page.number - b.data.page.number);
    const pages = [...new Set(byPage.map(report => report.data.page.number))];
    const complete = byPage.length === page.total && byPage.every((report, index) =>
      report.data.page.number === index + 1 && report.data.page.total === page.total);
    // Join the bytes before UTF-8 decoding because page boundaries can split a code point.
    const hex = complete ? byPage.map(report => report.data.page.content_hex).join("").replace(/(?:00|ff)+$/iu, "") : "";
    const original = new TextDecoder("utf-8", {fatal:true}).decode(l1sText(hex)).trimEnd();
    const blocks = original.split(/\r?\n/u).map(text => text.trim()).filter(Boolean);
    const packets = entries.flatMap(report => report.packets.map(packet => [...packet, report.data.page.number]))
      .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    return {...first,
      group:pages.length + "/" + page.total + "衛星ページ", key:first.key + ":combined", original, blocks,
      raw:"", packets, rx:packets.length, satellitePages:entries.length,
      data:{...common,complete,pages,total:page.total}};
  });
}

function archiveReports(archive) {
  const parsedFrames = new Map();
  const activeRuns=new Map(archive.runs.filter(run=>run.files.length).map(run=>[run.kind,run.day]));
  const reports = new Map();
  for (const [url, packets] of archive.groups) {
    for (const packet of packets) {
      const [time,satellite,raw] = packet;
      if (!parsedFrames.has(raw)) parsedFrames.set(raw,readL1s(raw));
      const frame=parsedFrames.get(raw);
      const kind="MT"+frame.mt;
      const day=activeRuns.get(kind);
      const received=day+"T"+time+"+09:00";
      if (!reports.has(frame.key)) {
        const decoded={mt:frame.mt,...(frame.mt===43 ? decodeDcr(frame.bits,received) : decodeDcx(frame.bits,received))};
        reports.set(frame.key,{...formatQzss(decoded,received),kind,cat:decoded.cat,day,received:day.slice(5).replace("-","/")+" "+time,
          archive:frame.mt===44,key:frame.key,raw,url,data:decoded.data,packets:[],rx:0});
      }
      const report=reports.get(frame.key);
      report.packets.push([time,satellite,raw]);
      report.rx++;
    }
  }
  return assembleNankai(reports.values());
}

const labelEn = field => field?.labels?.en ||
  (typeof qzssEnLabels !== "undefined" ? qzssEnLabels[field?.table]?.[field?.code] : undefined) ||
  field?.labels?.ja || (field?.code != null ? "Code " + field.code : String(field?.value ?? ""));

const conciseNotificationsEn = {
  "101":"Slight sea-level change possible.",
  "102":"Slight sea-level change possible (no damage expected).",
  "103":"Sea-level changes expected to continue.",
  "104":"Sea-level changes continue. Caution for swimming/fishing.",
  "105":"Sea-level changes continue. Caution for shore fishing.",
  "107":"No tsunami warnings or advisories in effect.",
  "109":"Higher waves at high tide. Extreme caution.",
  "110":"Higher waves at high tide. Caution.",
  "111":"Higher waves than observed may have arrived.",
  "112":"Tsunami height may rise further.",
  "113":"Tsunami may have already reached estimated coasts.",
  "114":"Max wave may arrive several hours after onset.",
  "115":"Offshore reading; coastal waves will be higher.",
  "121":"<Major Tsunami Warning> Severe damage. Evacuate now until lifted. Repeated waves.",
  "122":"<Tsunami Warning> Damage expected. Evacuate to high ground until lifted. Repeated waves.",
  "123":"<Tsunami Advisory> Sea/coast dangerous. Leave shore now; stay out until lifted.",
  "124":"<Tsunami Forecast> Slight sea-level change (no damage expected).",
  "131":"Evacuate now until lifted. Max wave may arrive hours after ETA.",
  "132":"Waves may exceed forecast in some areas.",
  "141":"Major tsunami comparable to 2011 earthquake expected.",
  "142":"Upgraded to Major/Tsunami Warning from offshore gauge.",
  "143":"Updated Major/Tsunami Warning from offshore gauge.",
  "144":"Upgraded to Major Tsunami Warning from offshore gauge.",
  "145":"Updated Major Tsunami Warning from offshore gauge.",
  "146":"Upgraded to Tsunami Warning from offshore gauge.",
  "147":"Updated Tsunami Warning from offshore gauge.",
  "148":"Updated tsunami height forecast from offshore gauge.",
  "149":"Evacuate immediately.",
  "150":"Nankai Trough Earthquake Info in effect.",
  "201":"Brace for strong shaking.",
  "211":"Tsunami warning/advisory in effect.",
  "212":"Slight sea-level change along Japan coasts (no damage).",
  "213":"Sea-level changes continue. Caution for swimming/fishing.",
  "214":"Sea-level changes continue. Caution for shore fishing.",
  "215":"No tsunami danger.",
  "216":"Tsunami possible if hypocenter is offshore.",
  "217":"Monitor further updates.",
  "221":"Wide-area Pacific tsunami possible.",
  "222":"Pacific tsunami possible.",
  "223":"NW Pacific tsunami possible.",
  "224":"Wide-area Indian Ocean tsunami possible.",
  "225":"Indian Ocean tsunami possible.",
  "226":"Local tsunami possible near epicenter.",
  "227":"Minor local tsunami possible (no damage expected).",
  "228":"Shallow offshore quake; tsunami possible.",
  "229":"Checking tsunami threat to Japan.",
  "230":"No tsunami impact on Japan.",
  "241":"EEW issued for this earthquake.",
  "242":"EEW issued (max Shindo 2).",
  "243":"EEW issued (max Shindo 1).",
  "244":"EEW issued (no Shindo 1+ observed).",
  "245":"EEW issued; no strong shaking observed.",
  "256":"Hypocenter data corrected.",
  "500":"Other disaster prevention notice."
};

const conciseNwpPotentialsEn = {
  "0":"No tsunami potential.",
  "1":"Wide-area destructive tsunami possible.",
  "2":"Regional destructive tsunami possible.",
  "3":"Local destructive tsunami possible near epicenter.",
  "4":"Very small local tsunami potential."
};

const conciseDcxInstructionsEn = {
  "1":"Take the best action now to save your life.",
  "127":"Take the best action now to save your life.",
  "128":"Missile launched. Shelter indoors or underground.",
  "129":"Missile passed. Avoid suspicious objects; call police/fire.",
  "130":"Missile fell in sea. Watch for suspicious objects.",
  "131":"Missile not expected to fly over Japan.",
  "132":"Possible impact nearby. Shelter indoors or underground now.",
  "133":"Missile intercepted. Debris risk; stay indoors.",
  "134":"Missile impacted nearby. Stay indoors and monitor updates.",
  "135":"Missile not expected to impact Japan.",
  "255":"Take the best action now to save your life.",
  "256":"Stay in place.",
  "257":"Stay inside/under a sturdy building.",
  "258":"Stay on 3rd floor or higher.",
  "259":"Stay underground.",
  "260":"Stay on high ground/mountain.",
  "261":"Stay near water.",
  "262":"Stay in a building handling chemicals.",
  "263":"Stay near cliffs/collapse-prone areas.",
  "512":"Move promptly.",
  "513":"Move inside/under a sturdy building.",
  "514":"Move to 3rd floor or higher.",
  "515":"Move underground.",
  "516":"Move to high ground/mountain.",
  "517":"Move to water area.",
  "518":"Move to a building handling chemicals.",
  "519":"Move to cliffs/collapse-prone areas.",
  "768":"Keep away.",
  "769":"Keep away from sturdy buildings.",
  "770":"Keep away from 3rd floor or higher.",
  "771":"Keep away from underground.",
  "772":"Keep away from mountains.",
  "773":"Keep away from water areas.",
  "774":"Keep away from buildings handling chemicals.",
  "775":"Keep away from cliffs/collapse-prone areas."
};

const dcrClassEn = {"0":"Unused","1":"Max Priority","2":"Priority","3":"Normal","7":"Training/Test"};
const dcrItEn = {"発表":"Issue","訂正":"Correction","取消":"Cancel"};
const dcrSerialEn = {"1":"Investigating","2":"Warning","3":"Advisory","4":"Update","5":"Megaquake Advisory","6":"Megaquake Alert","7":"End"};
const dcrAshTypeEn = {"1":"Preliminary","2":"Detailed"};
const dcrAshCodeEn = {"1":"Low ash fall","2":"Moderate ash fall","3":"Heavy ash fall","4":"Small lapilli","7":"Other"};
const dcrIntensityShortEn = {"1":"0","2":"1","3":"2","4":"3","5":"4","6":"5-","7":"5+","8":"6-","9":"6+","10":"7","11":"+"};
const dcrObsIntensityEn = {"1":"<4","2":"4","3":"5-","4":"5+","5":"6-","6":"6+","7":"7"};
const dcrFloodLevelEn = {"1":"Warning Lifted","2":"Flood Alert","3":"Flood Danger","4":"Flood Occurring"};
const dcrMarineCodeEn = {"0":"Warning Lifted","10":"Icing","11":"Dense Fog","12":"Swell","20":"Strong Wind","21":"Gale","22":"Storm","23":"Typhoon","31":"Other"};
const dcrWeatherCodeEn = {"1":"Heavy Snow Emergency","2":"Heavy Rain Emergency","3":"Storm Emergency","4":"Blizzard Emergency","5":"Storm Surge Emergency","6":"High Wave Emergency","7":"Heavy Rain","21":"Flood Warning","22":"Tornado Advisory","23":"Landslide Alert","31":"Other"};
const dcrTyphoonRefTypeEn = {"1":"Analysis","2":"Forecast","3":"Estimated"};
const dcrTyphoonScaleEn = {"0":"None","1":"Large","2":"Very Large"};
const dcrTyphoonIntensityEn = {"0":"None","1":"Strong","2":"Very Strong","3":"Violent"};
const dcxProviderEn = {1:"L-Alert",2:"J-Alert (FDMA)",3:"J-Alert (Ministries)",4:"Local Gov"};
const dcxStatusEn = {"試験":"Test","避難解除":"All Clear","誤報取消":"False Alarm Cancel","解除":"Lifted","更新":"Update","警報":"Alert"};

function formatQzssEnglish(report) {
  const {cat, data, archive, time} = report;
  const blocks = [], targetTexts = new Set(), instructionTexts = new Set(), gapBeforeTexts = new Set();
  const addInstructions = lines => {
    for (const text of lines) { blocks.push(text); instructionTexts.add(text); }
  };
  const addGapItems = lines => {
    for (const text of lines) { blocks.push(text); gapBeforeTexts.add(text); }
  };
  const cleanEnPref = s => String(s || "").replace(/\s+(Prefecture|Metropolis)$/u, "");
  const regions = unique((data.target_regions ?? []).map(r => cleanEnPref(labelEn(r))));
  const newlineRegions = (!archive && cat === 8) || (archive && data.target_regions?.[0]?.table === "qzss.dcx.ex1_target_area_code");
  const target = () => {
    if (!regions.length) return;
    const text = regions.length === 47 ? "Nationwide" : regions.join(newlineRegions ? "\n" : ", ");
    blocks.push(text);
    targetTexts.add(text);
  };
  const centre = (name, lat, lon) => blocks.push(name + " " + lat.toFixed(6) + "," + lon.toFixed(6));

  if (archive) {
    const provider = Number(data.provider.code);
    const group = Number(data.country.code) === 111 ? dcxProviderEn[provider] : undefined;
    const state = dcxInformationStatus(data);
    const status = dcxStatusEn[state.status] || state.status;
    const instruction = data.instruction.content;
    if (instruction.status !== "unsupported" && !["0","126","136"].includes(instruction.code)) {
      const useConcise = Number(data.country?.code) === 111 && Number(data.instruction?.library?.code) === 1 && Number(data.instruction?.library_version?.code) === 0;
      const text = ((useConcise ? conciseDcxInstructionsEn[instruction.code] : undefined) ?? labelEn(instruction)).trim();
      if (text) addInstructions([text]);
    }
    if (data.evacuation) blocks.push(data.evacuation.direction.code === "1" ? "Move to extra area." : "Leave extra area.");
    if (data.target_area_status) blocks.push("Unsupported target area (Country " + data.target_area_status.country_code + " / Provider " + data.target_area_status.provider_code + "). Check raw frame.");
    if (data.specific_settings && !data.specific_settings.refined_ellipse) blocks.push("Ellipse refinement code " + data.specific_settings.type.code + " unsupported (base center shown).");
    target();
    if (!state.test && !state.cleared && !state.jAlert) {
      const severity = ["","Moderate","Severe","Extreme"][Number(data.severity.code)];
      if (severity) blocks.push("Severity " + severity);
    }
    if (data.onset.value) blocks.push("Onset " + jst(data.onset.value));
    const duration = ["","<6h","6-12h","12-24h"][Number(data.duration.code)];
    if (duration) blocks.push("Duration " + duration);
    const ellipse = (name, item) => {
      if (!item) return;
      const {centre:pt, semi_major_axis_km:maj, semi_minor_axis_km:min, azimuth_deg:az} = item.value;
      centre(name, pt.latitude_deg, pt.longitude_deg);
      blocks.push("Maj " + maj + "km / Min " + min + "km / Az " + az + "deg (E-ref)");
    };
    ellipse("Main Ctr", data.specific_settings?.refined_ellipse ?? data.main_ellipse);
    ellipse("Extra Ctr", data.evacuation?.ellipse);
    const title = labelEn(data.hazard?.type) || ("Hazard Code " + cat);
    const header = "[" + status + "]" + (group ? " " + group : "") + "\n" + title;
    return {header, blocks:unique(blocks), targetBlocks:[...targetTexts], instructionBlocks:[...instructionTexts], gapBeforeBlocks:[...gapBeforeTexts], layout:standardLayout, time, archive, status, title};
  }

  let title = {1:"EEW",2:"Earthquake (Hypocenter)",3:"Earthquake (Intensity)",4:"Nankai Trough Eq Info",5:"Tsunami Info",6:"NW Pacific Tsunami Info",
    8:"Volcano Info",9:"Ash Fall Forecast",10:"Weather Info",11:"Flood Info",12:"Typhoon Info",14:"Marine Info"}[cat] || ("MT43 Hazard (Code " + cat + ")");
  const itStatus = dcrInformationStatus(cat, data.information_type.code);
  const rcCode = data.report_classification?.code;
  const rc = dcrClassEn[rcCode] || labelEn(data.report_classification);
  const status = dcrItEn[itStatus] || itStatus;

  const groupEn = (items, keyFn, sep = "\n", regionSep = "\n") => {
    const groups = new Map();
    for (const item of items) {
      const k = keyFn(item);
      if (!groups.has(k)) groups.set(k, new Set());
      groups.get(k).add(cleanEnPref(labelEn(item.region)));
    }
    return Array.from(groups, ([k, rs]) => k + sep + Array.from(rs).join(regionSep));
  };
  const warnGroupsEn = (items, mapFn) => {
    const groups = new Map();
    for (const item of items) {
      const code = item.warning.code;
      if (!groups.has(code)) groups.set(code, {code, name:mapFn(code) || labelEn(item.warning), regions:new Set()});
      groups.get(code).regions.add(cleanEnPref(labelEn(item.region)));
    }
    return [...groups.values()].map(g => ({...g, regions:[...g.regions]}));
  };
  const notifEn = items => unique((items ?? []).map(i => (conciseNotificationsEn[i.code] ?? labelEn(i)).trim()).filter(Boolean));
  const depthText = field => field?.code ? field.code + "km" : labelEn(field);
  const magText = field => field?.code ? (Number(field.code) / 10).toFixed(1) : labelEn(field);

  if (cat === 5) {
    const cleared = data.warning.code === "2" || itStatus === "取消";
    const wLabel = labelEn(data.warning);
    if (wLabel) title = "Tsunami Info (" + wLabel + ")";
    const notes = cleared ? (data.notifications ?? []).filter(i => i.code === "103") : data.notifications;
    addInstructions(notifEn(notes));
    const fRegions = unique(data.forecasts.map(i => cleanEnPref(labelEn(i.region))));
    if (cleared) {
      if (fRegions.length) {
        const text = "☀ Warning Lifted\n" + fRegions.join("\n");
        blocks.push(text);
        targetTexts.add(text);
      }
    } else {
      addGapItems(groupEn(data.forecasts, i => "🌊 ETA " + (jst(i.arrival.value).slice(6) || "Unknown") + " / H " + labelEn(i.height)));
    }
  } else if (cat === 6) {
    const pot = conciseNwpPotentialsEn[data.tsunamigenic_potential.code];
    if (pot) blocks.push(pot);
    else if (labelEn(data.tsunamigenic_potential)) blocks.push("Potential " + labelEn(data.tsunamigenic_potential));
    addGapItems(groupEn(data.forecasts, i => "🌊 ETA " + (i.arrival.value ? jst(i.arrival.value).slice(6) : "Unknown") + " / H " + labelEn(i.height)));
  } else if (cat === 12) {
    if (itStatus === "取消") {
      title += " (Lifted)";
      blocks.push("Lifted");
    } else {
      if (data.typhoon_number.value) blocks.push("🌀 Typhoon No." + String(data.typhoon_number.value).padStart(2, "0"));
      if (data.reference_time.value) blocks.push("Ref " + jst(data.reference_time.value) + " (" + (dcrTyphoonRefTypeEn[data.reference_time_type.code] || labelEn(data.reference_time_type)) + ")");
      if (data.elapsed_hours.value) blocks.push("+" + data.elapsed_hours.value + "h from Ref");
      if (data.scale_category.code !== "0") blocks.push("Scale " + (dcrTyphoonScaleEn[data.scale_category.code] || labelEn(data.scale_category)));
      if (data.intensity_category.code !== "0") blocks.push("Intensity " + (dcrTyphoonIntensityEn[data.intensity_category.code] || labelEn(data.intensity_category)));
      if (data.central_pressure.value) blocks.push("Pressure " + data.central_pressure.value + "hPa");
      if (data.maximum_wind_speed.value) blocks.push("Max Wind " + data.maximum_wind_speed.value + "m/s");
      if (data.maximum_gust_speed.value) blocks.push("Gust " + data.maximum_gust_speed.value + "m/s");
      if (data.typhoon_number.value) centre("Center", data.position.value.latitude, data.position.value.longitude);
    }
  } else if (cat === 14) {
    const cleared = data.warnings.length > 0 && data.warnings.every(i => i.warning.code === "0");
    if (cleared) {
      title += " (Lifted)";
      for (const g of warnGroupsEn(data.warnings, c => dcrMarineCodeEn[c])) addGapItems([regionalLines("☀ Warning Lifted", g.regions)]);
    } else {
      for (const g of warnGroupsEn(data.warnings, c => dcrMarineCodeEn[c])) addGapItems([regionalLines(marineEmoji(g.code) + " " + g.name, g.regions)]);
    }
  } else {
    addInstructions(notifEn(data.notifications));
  }

  if (![5,6,14].includes(cat)) target();
  if (cat === 1 || cat === 2) {
    blocks.push("Origin " + labelEn(data.epicenter), "M" + magText(data.magnitude) + " / Depth " + depthText(data.depth));
  }
  if (cat === 1) {
    const lo = dcrIntensityShortEn[data.intensity_lower?.code] || labelEn(data.intensity_lower);
    const hiCode = data.intensity_upper?.code;
    const hi = dcrIntensityShortEn[hiCode] || labelEn(data.intensity_upper);
    blocks.push("Shindo " + (hiCode === "11" ? lo + "+" : hi && hi !== lo ? lo + "-" + hi : lo));
    const lgLo = Number(data.long_period_ground_motion_lower?.code || 0);
    const lgHi = Number(data.long_period_ground_motion_upper?.code || 0);
    if (lgLo > 0) {
      const l = String(Math.max(0, lgLo - 1));
      const h = lgHi === 6 ? "+" : lgHi > 0 ? String(Math.max(0, lgHi - 1)) : "";
      blocks.push("LPGM Class " + (h === "+" ? l + "+" : h ? l + "-" + h : l));
    }
  }
  if (data.observations) blocks.push(...groupEn(data.observations, i => "Shindo " + (dcrObsIntensityEn[i.intensity.code] || labelEn(i.intensity)), " ", ", "));
  if (data.occurrence_time?.value) {
    const occText = "Occurred " + jst(data.occurrence_time.value);
    blocks.push(occText);
    if (cat === 3) gapBeforeTexts.add(occText);
  }
  if (data.position && cat !== 12) centre("Coord", data.position.value.latitude, data.position.value.longitude);
  if (cat === 8) blocks.unshift("🌋 " + labelEn(data.volcano) + " " + labelEn(data.warning));
  if (cat === 9) {
    const ashT = dcrAshTypeEn[data.warning_type?.code] || labelEn(data.warning_type);
    if (ashT) title += " (" + ashT + ")";
    addGapItems(groupEn(data.forecasts, i => "🌋 +" + i.elapsed_time.code + "h " + (dcrAshCodeEn[i.warning.code] || labelEn(i.warning))));
  }
  if (data.activity_time?.value) blocks.push(labelEn(data.volcano) + " Activity " + jst(data.activity_time.value));
  if (data.warnings) {
    if (cat !== 14) {
      if (cat === 10) {
        const cleared = data.warning_state.code === "2";
        for (const g of warnGroupsEn(data.warnings, c => dcrWeatherCodeEn[c])) {
          addGapItems([regionalLines(cleared ? "☀ Lifted " + g.name : weatherEmoji(g.code) + " " + g.name, g.regions)]);
        }
      } else if (cat === 11) {
        for (const g of warnGroupsEn(data.warnings, c => dcrFloodLevelEn[c])) {
          const prefix = g.code === "1" ? "☀ " : ["2","3","4"].includes(g.code) ? "🌊 " : "🚨 ";
          addGapItems([regionalLines(prefix + g.name, g.regions)]);
        }
      } else {
        for (const g of warnGroupsEn(data.warnings, () => "")) addGapItems([regionalLines(g.name, g.regions)]);
      }
    }
    if (cat === 10 && data.warning_state?.code === "2") title += " (Lifted)";
    if (cat === 11 && data.warnings.length && data.warnings.every(i => i.warning.code === "1")) title += " (Lifted)";
  }
  if (data.unsupported_payload) blocks.push("Details for this hazard category are unsupported.");
  if (data.page && (dcrSerialEn[data.information_serial?.code] || labelEn(data.information_serial))) {
    title += " (" + (dcrSerialEn[data.information_serial.code] || labelEn(data.information_serial)) + ")";
  }
  if (cat === 4 && report.original) blocks.push(report.original);
  if (itStatus && itStatus !== "発表" && !(itStatus === "取消" && title.includes("(Lifted)"))) title += " (" + status + ")";
  const header = (rc ? "[" + rc + "] " : "") + time + " Issued\n" + title;
  return {header, blocks:unique(blocks), targetBlocks:[...targetTexts], instructionBlocks:[...instructionTexts], gapBeforeBlocks:[...gapBeforeTexts], layout:standardLayout, time, archive, status, title};
}

