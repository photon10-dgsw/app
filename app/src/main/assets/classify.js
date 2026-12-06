// 시험 신호 탐지기 — 판별
//
// 블루투스 광고 신호와 Wi-Fi 목록을 「무엇으로 보이는가」로 가른다. 화면과 검사(tools/판별test.js)가
// 이 파일 하나를 같이 쓴다. 본체(Program.cs)는 값을 듣기만 하고 여기서만 뜻을 붙인다.
//
// ⚠ 여기 값은 전부 「추정」이다. 제조사가 공개한 규격이 아니라 공개 분석 자료에서 온 것이라
//    기기 판이 바뀌면 틀릴 수 있다. 그래서 화면은 이것만으로 부정행위를 단정하지 않는다.
//    근거 — 애플 신호: furiousMAC/continuity (nearby_info · proximity_pairing · findmy),
//           에어팟 착용 칸: adolfintel/OpenPods PodsStatus.java, 대조: hexway/apple_bleee.
//
// 주의도  3 = 확인 필요(착용 중 이어폰 · 켜진 폰 · 찬 워치 · 스마트 안경 · 폰 핫스팟)
//         2 = 주의(이어폰 · 워치 · 폰으로 보이나 상태는 모름)
//         1 = 참고
//         0 = 무관해 보임(PC · TV · 걷어 둔 기기의 찾기 신호)

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.판별 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── 제조사 번호(블루투스 SIG). 이름표는 tables.js 가 따로 준다. 여기는 종류를 가르는 것만.
  var 안경회사 = { 0x01AB: 'Meta', 0x058E: 'Meta', 0x0D53: 'Luxottica(레이밴 · 오클리)', 0x03C2: 'Snap', 0x060C: 'Vuzix', 0x10F9: 'Even Realities' };
  var 워치회사 = { 0x0087: 'Garmin', 0x0157: 'Huami(어메이즈핏 · 미밴드)', 0x006B: 'Polar', 0x00D1: 'Polar', 0x009F: 'Suunto', 0x02B2: 'Oura', 0x0304: 'Oura', 0x03FF: 'Withings' };
  var 오디오회사 = { 0x009E: 'Bose', 0x0057: 'Harman(JBL)', 0x075A: 'Harman(JBL)', 0x0067: 'Jabra', 0x0055: 'Plantronics', 0x00CC: 'Beats', 0x0103: 'Bang & Olufsen',
    0x0494: 'Sennheiser', 0x0618: 'Audio-Technica', 0x07C9: 'Skullcandy', 0x07E0: 'Edifier', 0x0CAC: 'Shokz', 0x0CC2: 'Anker(사운드코어)', 0x0CCB: 'Nothing', 0x0CE9: 'JLab' };
  var 태그회사 = { 0x067C: 'Tile', 0x08C3: 'Chipolo' };

  // ── 이름으로 가르기. 광고에 이름을 싣는 기기는 적지만, 실으면 가장 믿을 만하다.
  var 이름규칙 = [
    ['안경', /ray-?ban|meta (view|glass)|oakley meta|spectacles|xreal|rokid|rayneo|even g\d|vuzix|smart ?glass|스마트 ?안경/i],
    ['이어폰', /airpods|buds|earbud|earphone|headphone|headset|freebuds|wf-\d|wh-\d|linkbuds|jbl|tune ?\d|soundcore|qcy|jabra|bose|beats|shokz|aftershokz|openrun|opencomm|ear \(|이어|버즈|톤프리|tone free|pods/i],
    ['워치', /watch|band ?\d|smart band|mi band|fit ?\d|galaxy fit|amazfit|forerunner|venu|fenix|vivo(active|smart)|instinct|charge \d|versa|inspire|ring|워치|밴드/i],
    ['태그', /smarttag|smart tag|airtag|tile|chipolo|태그/i],
    ['폰', /iphone|ipad|galaxy [sazm]\d|galaxy (z|note|tab)|sm-[a-z]\d|pixel \d|redmi|xiaomi \d|아이폰|갤럭시/i],
    ['가전', /\btv\b|\[tv\]|qled|oled|printer|프린터|beam|monitor|모니터|speaker|스피커|soundbar|사운드바|refrigerator|air ?con|에어컨|washer|세탁|공기청정|chromecast|homepod|doorlock|도어락/i],
    ['PC', /laptop|desktop|macbook|imac|notebook|노트북|^desktop-|^laptop-/i]
  ];

  // ── 에어팟류 모델(신호에 든 2바이트). OpenPods 의 표.
  var 에어팟모델 = { '0220': 'AirPods 1', '0f20': 'AirPods 2', '1320': 'AirPods 3', '1920': 'AirPods 4', '1b20': 'AirPods 4(ANC)', '0e20': 'AirPods Pro',
    '1420': 'AirPods Pro 2', '2420': 'AirPods Pro 2', '2720': 'AirPods Pro 3', '0a20': 'AirPods Max', '1f20': 'AirPods Max',
    '0b20': 'Powerbeats Pro', '0520': 'BeatsX', '1020': 'Beats Flex', '0620': 'Beats Solo 3', '0920': 'Beats Studio 3', '0320': 'Powerbeats 3',
    '1120': 'Beats Studio Buds', '1220': 'Beats Fit Pro', '1620': 'Beats Studio Buds+' };

  // ✔ 정해진 것 — 애플 「주변 정보」(0x10)의 활동 값(화면 켜짐 · 통화 중 …)은 읽지 않는다 (2026-11-27 실측).
  //    공개 문서(furiousMAC · hexway, 2019~2020)는 아래 4비트를 활동 값이라 하지만, 학교에서 잡은
  //    애플 기기 144대에서 16가지 값이 4~13대씩 고르게 나왔다(아침 8시 50분에 「통화 중」 10대 · 「운전 중」 12대).
  //    지금 아이폰에서는 뜻이 없는 값이다. 읽으면 멀쩡한 폰에 「화면 켜짐」이 붙는다.
  //    다시 넣기 전에, 화면을 켠 · 끈 아이폰 한 대를 곁에 두고 값이 따라 바뀌는지부터 잰다.

  function 바이트들(hex) {
    var out = [];
    for (var i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    return out;
  }

  // 애플 제조사 칸은 [종류 1][길이 1][값…] 이 이어진다.
  function 애플조각(hex) {
    var b = 바이트들(hex), out = [], i = 0;
    while (i + 2 <= b.length) {
      var t = b[i], len = b[i + 1];
      if (t === 0x01) { out.push({ t: t, d: b.slice(i + 1), h: hex.substr((i + 1) * 2) }); break; }   // 옛 꼴: 길이 칸 없이 끝까지
      if (i + 2 + len > b.length) len = b.length - i - 2;
      out.push({ t: t, d: b.slice(i + 2, i + 2 + len), h: hex.substr(i * 2, (2 + len) * 2) });
      i += 2 + len;
    }
    return out;
  }

  // 에어팟 착용 — OpenPods 가 읽는 자리 그대로. h 는 「07 19 01 …」로 시작하는 16진 글.
  function 에어팟읽기(h) {
    if (h.length < 16) return { 모델: '', 착용: null };
    var n = function (i) { return parseInt(h.charAt(i), 16); };
    var 뒤집힘 = (n(10) & 0x2) === 0;
    var 귀 = n(11), 충전 = n(14);
    var 왼 = (귀 & (뒤집힘 ? 0x8 : 0x2)) !== 0, 오른 = (귀 & (뒤집힘 ? 0x2 : 0x8)) !== 0;
    var 모델 = 에어팟모델[h.substr(6, 4)] || '';
    var 왼전지 = n(뒤집힘 ? 12 : 13), 오른전지 = n(뒤집힘 ? 13 : 12);
    return {
      모델: 모델, 왼: 왼, 오른: 오른, 착용: (왼 ? 1 : 0) + (오른 ? 1 : 0),
      케이스충전: (충전 & 0x4) !== 0, 알충전: (충전 & 0x3) !== 0,
      전지: [왼전지, 오른전지].map(function (x) { return x <= 10 ? x * 10 : null; })
    };
  }

  // 주소 꼴. 임의 주소의 맨 위 두 비트: 11 고정 임의 · 01 바뀌는 사설 · 00 풀 수 없는 사설.
  function 주소꼴(a, at) {
    if (/^public$/i.test(at || '')) return '공개';
    var top = parseInt(a.substr(0, 2), 16) >> 6;
    if (top === 3) return '고정';
    if (top === 1) return '바뀜';
    if (top === 0) return '일회';
    return '임의';
  }

  function 이름종류(nm) {
    if (!nm) return '';
    for (var i = 0; i < 이름규칙.length; i++) if (이름규칙[i][1].test(nm)) return 이름규칙[i][0];
    return '';
  }

  // GAP 겉모습 값(위 10비트가 큰 갈래).
  function 겉모습종류(ap) {
    if (ap == null || ap < 0) return '';
    var c = ap >> 6;
    if (c === 1) return '폰';
    if (c === 2) return 'PC';
    if (c === 3) return '워치';
    if (c === 0x0F) return '입력기기';
    if (c === 0x21 || c === 0x22 || c === 0x25 || c === 0x29) return '이어폰';
    if (c === 0x07) return '안경';           // Eye-glasses
    if (c === 0x0D || c === 0x0C || c === 0x11 || c === 0x10) return '워치';   // 맥박 · 운동 센서류
    return '';
  }

  var 종류표 = {
    '이어폰': ['이어폰 · 헤드폰', 2], '워치': ['워치 · 밴드', 2], '폰': ['폰 · 태블릿', 2], '안경': ['스마트 안경 가능', 3],
    '태그': ['분실 방지 태그', 0], '찾기': ['찾기 신호', 0], 'PC': ['PC · 주변기기', 0], '가전': ['TV · 가전', 0],
    '입력기기': ['키보드 · 마우스 · 펜', 0], '비콘': ['고정 비콘', 0], '모름': ['알 수 없음', 1]
  };

  // ── 블루투스 한 기기를 가른다.  d = 본체가 주는 꼴 { a, at, nm, ap, mf:[{c,h}], sv:[], sd:{} }
  //    회사이름 = 번호 → 이름 함수(없어도 된다)
  function 블루투스(d, 회사이름) {
    var 종류 = '', 제조사 = '', 모델 = '', 상태 = [], 근거 = [], 주의 = null;
    var mf = d.mf || [], sv = d.sv || [], sd = d.sd || {};
    var has = function (u) { return sv.indexOf(u) >= 0 || sd[u] != null; };
    var 정하기 = function (k, why) { if (!종류) { 종류 = k; if (why) 근거.push(why); } };

    // 한 기기가 여러 꼴의 신호를 번갈아 낸다. 최근 것부터 보고, 같은 종류의 조각은 가장 최근 것 하나만 읽는다
    // (안 그러면 옛 상태와 새 상태가 한 줄에 같이 찍힌다).
    mf = mf.slice().sort(function (p, q) { return (q.t || 0) - (p.t || 0); });
    var 본조각 = {}, 찾기말 = '';

    for (var i = 0; i < mf.length; i++) {
      var c = mf[i].c, h = mf[i].h || '';
      if (!제조사) 제조사 = (회사이름 && 회사이름(c)) || '';

      if (c === 0x004C) {
        제조사 = 'Apple';
        var 조각 = 애플조각(h);
        for (var k = 0; k < 조각.length; k++) {
          var s = 조각[k];
          if (본조각[s.t]) continue;
          본조각[s.t] = 1;
          if (s.t === 0x07) {
            종류 = '이어폰';
            // 착용 칸은 「07 19 01 …」 꼴에만 있다. 「07 11 06 …」 같은 꼴은 값이 암호화돼 있어 읽지 않는다.
            if (s.d.length >= 6 && s.d[0] === 0x01) {
              var e = 에어팟읽기(s.h);
              모델 = e.모델 || '에어팟 · 비츠 계열';
              근거.push('애플 이어폰 신호(0x07)');
              if (e.착용 === 2) { 상태.push('양쪽 귀에 착용'); 주의 = 3; }
              else if (e.착용 === 1) { 상태.push('한쪽 귀에 착용'); 주의 = 3; }
              else { 상태.push(e.알충전 ? '케이스 안(충전 중)' : '귀에 꽂지 않음'); 주의 = e.알충전 ? 1 : 2; }
            } else {
              모델 = '에어팟 · 비츠 계열';
              근거.push('애플 이어폰 신호(0x07, 상태를 싣지 않는 꼴)');
              상태.push('착용 여부 모름'); 주의 = 2;
            }
          } else if (s.t === 0x12) {
            if (!종류 || 종류 === '폰') 종류 = '찾기';
            근거.push('애플 「나의 찾기」 신호(0x12)');
            var 곁 = s.d.length > 0 && (s.d[0] & 0x04) !== 0;
            찾기말 = 곁 ? '주인 기기가 가까이 있음' : '꺼졌거나 주인과 떨어진 애플 기기 · 에어태그';
            if (주의 == null) 주의 = 0;
          } else if (s.t === 0x10) {
            // 켜져 있는 아이폰 · 아이패드 · 맥 · 애플워치가 늘 내는 신호. 무엇을 하는 중인지는 읽지 않는다(위 「정해진 것」).
            if (!종류 || 종류 === '찾기') 종류 = '폰';
            근거.push('애플 「주변 정보」 신호(0x10) — 켜져 있는 애플 기기');
            상태.push('켜져 있음');
            if (주의 == null || 주의 < 2) 주의 = 2;
          } else if (s.t === 0x0B) { 정하기('워치', '애플 「매직 스위치」 신호 — 폰과 떨어진 애플워치'); }
          else if (s.t === 0x0C || s.t === 0x0F || s.t === 0x05 || s.t === 0x0D || s.t === 0x0E || s.t === 0x08) {
            정하기('폰', '애플 연동 신호(0x' + s.t.toString(16) + ')');
            if (s.t === 0x0E || s.t === 0x0D) 상태.push('개인용 핫스팟 관련 신호');
          } else if (s.t === 0x02 && s.d.length >= 21) { 정하기('비콘', 'iBeacon'); }
          else if (s.t === 0x06 || s.t === 0x03 || s.t === 0x09 || s.t === 0x0A) { 정하기('가전', '애플 홈 · 에어플레이 · 프린터 신호'); }
        }
        if (!종류) { 종류 = '폰'; 근거.push('애플 기기(종류 값 모름)'); if (주의 == null) 주의 = 1; }
      }
      else if (c === 0x0006) {
        정하기('PC', '마이크로소프트 신호 — 윈도우 PC나 그 주변기기');
      }
      else if (안경회사[c]) { 종류 = '안경'; 제조사 = 안경회사[c]; 근거.push('스마트 안경 · 헤드셋을 만드는 회사 번호'); 주의 = 3; }
      else if (워치회사[c]) { 정하기('워치', '워치 · 밴드 회사 번호'); 제조사 = 워치회사[c]; }
      else if (오디오회사[c]) { 정하기('이어폰', '오디오 기기 회사 번호'); 제조사 = 오디오회사[c]; }
      else if (태그회사[c]) { 정하기('태그', '태그 회사 번호'); 제조사 = 태그회사[c]; }
      else if (c === 0x0075) { 제조사 = 'Samsung'; }
    }

    // 에어팟도 「나의 찾기」 신호를 함께 낸다. 그 말은 찾기 신호뿐인 기기에만 붙인다
    // (안 그러면 귀에 꽂은 이어폰에 「꺼졌거나 떨어진 기기」가 같이 찍힌다 — 실측).
    if (찾기말 && 종류 === '찾기') 상태.push(찾기말);

    // 서비스 번호
    if (has('fd5a')) { 정하기('찾기', '삼성 「스마트싱스 찾기」 신호'); if (!제조사) 제조사 = 'Samsung'; 상태.push('스마트태그 또는 오프라인 찾기를 켠 갤럭시 기기'); }
    // fd69: 2026-11-27 학교 실측에서 이름이 붙은 것은 전부 갤럭시 버즈였다(Buds3 · Buds2 Pro · Buds3 Pro).
    if (has('fd69')) { 정하기('이어폰', '삼성 신호(fd69) — 갤럭시 버즈 계열로 보임'); if (!제조사) 제조사 = 'Samsung'; 상태.push('착용 여부 모름'); }
    if (has('fe2c')) { 정하기('이어폰', '구글 「패스트 페어」 신호 — 대개 이어폰 · 헤드폰'); 상태.push('전원 켜짐(케이스 밖)일 수 있음'); }
    if (has('feed') || has('feec')) 정하기('태그', 'Tile 태그 신호');
    if (has('fee0')) { 정하기('워치', '미밴드 계열 신호'); }
    if (has('180d') || has('1814') || has('1816') || has('1826')) 정하기('워치', '맥박 · 운동 센서 서비스');
    if (has('184e') || has('1850') || has('1853') || has('1854') || has('184f') || has('1844') || has('fdf0')) 정하기('이어폰', '블루투스 LE 오디오 · 보청기 서비스');
    if (has('1812')) 정하기('입력기기', '입력기기 서비스');
    if (has('feaa')) 정하기('비콘', '에디스톤 비콘 · 구글 찾기 신호');
    if (has('fef3') || has('fe9f') || has('fcf1')) {
      if (!종류) { 종류 = '폰'; 근거.push('구글 주변 연결 신호 — 켜져 있는 안드로이드 기기로 보임'); 상태.push('켜져 있음'); if (주의 == null) 주의 = 2; }
      if (!제조사) 제조사 = '안드로이드(구글 신호)';
    }

    // 이름 · 겉모습은 위보다 믿을 만하면 덮어쓴다(이름에 「Buds」가 있으면 삼성 번호만 본 것보다 낫다).
    var 이름쪽 = 이름종류(d.nm);
    if (이름쪽 && (!종류 || 종류 === '폰' || 종류 === 'PC' || 종류 === '모름' || 종류 === '찾기')) { 종류 = 이름쪽; 근거.push('이름 「' + d.nm + '」'); if (이름쪽 === '안경') 주의 = 3; }
    var 겉 = 겉모습종류(d.ap);
    if (겉 && !종류) { 종류 = 겉; 근거.push('겉모습 값 ' + d.ap); }

    if (!종류) {
      종류 = '모름';
      if (!mf.length && !sv.length && !d.nm) 근거.push('제조사 · 이름을 싣지 않은 신호');
    }
    if (주의 == null) 주의 = 종류표[종류][1];
    // 종류는 모르지만 삼성 번호를 싣고 주소를 바꿔 가며 내는 신호 — 폰 · 워치 · 버즈 가운데 하나다(TV 는 공개 주소에 이름을 싣는다).
    // 2026-11-27 학교 실측에서 17분에 98개. 종류를 지어내지는 않고 주의만 올린다.
    if (종류 === '모름' && 제조사 === 'Samsung' && 주소꼴(d.a, d.at) !== '공개') {
      주의 = 2; 근거.push('삼성 기기 — 폰 · 워치 · 버즈 가운데 하나일 수 있음');
    }

    return {
      종류: 종류, 종류말: 종류표[종류][0], 제조사: 제조사, 모델: 모델,
      상태: 상태, 근거: 근거, 주의: 주의, 주소꼴: 주소꼴(d.a, d.at)
    };
  }

  // ── Wi-Fi 한 줄을 가른다.  w = { b: 'aabbccddeeff', s: 이름, ou: ['0017f2'…], bt, cap }
  var 폰이름 = /iphone|ipad|의 ?아이폰|아이폰|galaxy|갤럭시|androidap|android[-_ ]|^sm-[a-z]\d|pixel|redmi|xiaomi|^mi \d|poco|oppo|vivo|huawei|honor|oneplus|nothing phone|^lg[-_ ]?[vgq]\d|hotspot|핫스팟|테더링/i;
  var 카메라이름 = /cam|ipc|v380|lookcam|hdwifi|a9[-_]|^mv\d|^cm[-_]|dvr|spy|365cam|yi[-_]|tapo_cam|^jxlcam|^bvcam|^icam/i;
  var 다이렉트이름 = /^direct-/i;
  var 통신사공유기 = /iptime|kt[_ ]?(giga|wifi)|olleh|u\+ ?(net|zone)|sk[_ ]?(wifi|broadband)|t wifi|^tp-link|netgear|asus|mercusys|^egg|pocket-?fi|public wifi|eduroam|school|학교|교무|교실|_edu|sen[_-]|goe[_-]/i;

  function 와이파이(w) {
    var s = w.s || '', b = w.b || '', ou = w.ou || [];
    var 임의주소 = b.length >= 2 && (parseInt(b.charAt(1), 16) & 0x2) !== 0;
    var 애플표식 = ou.indexOf('0017f2') >= 0;
    var 대역 = w.fq ? (w.fq < 3000000 ? '2.4GHz' : (w.fq < 5925000 ? '5GHz' : '6GHz')) : '';
    var 근거 = [], 종류, 주의;

    if (w.bt === 2) { 종류 = '기기끼리 직접 연결(애드혹)'; 주의 = 3; 근거.push('공유기가 아닌 기기 간 연결'); }
    else if (다이렉트이름.test(s)) { 종류 = 'Wi-Fi 다이렉트(프린터 · TV · 화면 공유)'; 주의 = 1; 근거.push('이름이 DIRECT- 로 시작'); }
    else if (폰이름.test(s)) { 종류 = '폰 핫스팟으로 보임'; 주의 = 3; 근거.push('이름 「' + s + '」'); }
    else if (카메라이름.test(s) && !통신사공유기.test(s)) { 종류 = '카메라 · 소형 기기일 수 있음'; 주의 = 3; 근거.push('이름 「' + s + '」'); }
    else if (애플표식 && 임의주소) { 종류 = '애플 기기 핫스팟일 수 있음'; 주의 = 3; 근거.push('애플 표식 + 임의로 만든 주소'); }
    else if (통신사공유기.test(s)) { 종류 = '공유기로 보임'; 주의 = 0; 근거.push('이름 「' + s + '」'); }
    // 임의로 만든 주소는 폰 핫스팟도 쓰지만 학교 공유기의 덧이름도 쓴다(실측: 「정보실-5G」가 이 꼴).
    // 그래서 이것만으로는 올리지 않는다 — 기준 등록 뒤에 새로 뜨면 화면이 따로 올린다.
    else if (임의주소) { 종류 = s ? '종류를 알 수 없는 Wi-Fi' : '이름을 숨긴 신호'; 주의 = 1; 근거.push('임의로 만든 주소(폰 핫스팟 · 공유기의 덧이름 둘 다 이 꼴)'); }
    else if (!s) { 종류 = '이름을 숨긴 공유기'; 주의 = 1; }
    else { 종류 = '공유기로 보임'; 주의 = 1; 근거.push('제조사가 박은 주소'); }

    return { 종류: 종류, 주의: 주의, 근거: 근거, 대역: 대역, 임의주소: 임의주소, 잠김: (w.cap & 0x10) !== 0 };
  }

  // ── 세기를 말로. 벽 · 몸 · 가방에 따라 10 이상 흔들린다 — 어림이다.
  function 거리말(r) {
    if (r >= -50) return '바로 곁';
    if (r >= -62) return '가까움';
    if (r >= -74) return '교실 안쯤';
    if (r >= -85) return '멀다';
    return '아주 멀다';
  }

  // ── 바뀌는 주소 잇기.
  //    사설 주소는 15분쯤마다 바뀐다. 옛 주소가 멎은 바로 뒤에 같은 꼴의 새 주소가 비슷한 세기로
  //    나타났고, 그런 짝이 딱 하나뿐일 때만 「같은 기기」로 잇는다. 헷갈리면 잇지 않는다
  //    (잘못 이으면 새로 나타난 기기를 놓친다).
  //    목록 = [{ a, f, l, r, 꼴 }] — 꼴 은 종류 · 제조사 · 모델을 붙인 글.
  //    돌려주는 것 = { 주소: 뿌리 주소 }
  var 잇기틈 = 25000, 잇기확인 = 8000, 잇기세기 = 15;
  function 주소잇기(목록, now) {
    var 앞 = {};     // 새 주소 → 옛 주소
    var 후보들 = {}, 옛쓰임 = {};
    var 바뀌는 = 목록.filter(function (d) { return d.바뀜; });
    바뀌는.forEach(function (n) {
      if (now - n.f < 잇기확인) return;                    // 옛 주소가 정말 멎었는지 볼 시간
      바뀌는.forEach(function (o) {
        if (o === n || o.꼴 !== n.꼴) return;
        if (o.f >= n.f) return;
        if (o.l > n.f + 3000) return;                      // 새 주소가 나온 뒤에도 옛 주소가 계속 들리면 딴 기기
        if (n.f - o.l > 잇기틈) return;
        if (Math.abs(o.r - n.r) > 잇기세기) return;
        (후보들[n.a] = 후보들[n.a] || []).push(o.a);
        (옛쓰임[o.a] = 옛쓰임[o.a] || []).push(n.a);
      });
    });
    Object.keys(후보들).forEach(function (na) {
      var c = 후보들[na];
      if (c.length === 1 && 옛쓰임[c[0]].length === 1) 앞[na] = c[0];
    });
    var 뿌리 = {};
    목록.forEach(function (d) {
      var a = d.a, 돌 = 0;
      while (앞[a] && 돌++ < 200) a = 앞[a];
      뿌리[d.a] = a;
    });
    return 뿌리;
  }

  // ── 주파수(kHz) → 대역과 채널 번호.
  function 채널(fq) {
    var m = Math.round((fq || 0) / 1000);
    if (m >= 2412 && m <= 2472) return { 대역: '2.4', 번호: (m - 2407) / 5 };
    if (m === 2484) return { 대역: '2.4', 번호: 14 };
    if (m >= 5000 && m < 5925) return { 대역: '5', 번호: (m - 5000) / 5 };
    if (m >= 5925 && m <= 7125) return { 대역: '6', 번호: (m - 5950) / 5 };
    return { 대역: '', 번호: 0 };
  }

  // ── 세기로 거리 어림.  ⚠ 벽 · 몸 · 가방에 가려지면 두세 배까지 틀린다. 「약」이다.
  //    Wi-Fi: 가로막는 것이 없을 때의 식(자유 공간) — WiFi Analyzer 앱이 쓰는 것과 같아 숫자가 비슷하게 나온다.
  //           거리(m) = 10 ^ ((27.55 − 20·log10(주파수 MHz) + |세기|) / 20)
  //    블루투스: 어느 기기든 1m 에서 −59 로 들린다고 보고, 실내 줄어듦 2.5 로 셈.
  //           낮 · 높 은 줄어듦을 3(막힘 많음) · 2(막힘 없음)로 두었을 때의 값이다.
  function 거리어림(kind, rssi, fq, tx) {
    var r1 = function (v) { return Math.round(v * 10) / 10; };
    if (kind === 'wifi') {
      var mhz = (fq || 2437000) / 1000;
      var m = Math.pow(10, (27.55 - 20 * Math.log(mhz) / Math.LN10 + Math.abs(rssi)) / 20);
      return { m: r1(m), 낮: r1(m / 2), 높: r1(m * 1.5) };
    }
    // 기기가 싣는 「보내는 세기」 값은 쓰지 않는다. 그 값으로 맞췄더니 같은 세기(-63)인데 그 값을 싣는
    // 아이폰만 「약 20m」로 나왔다(2026-11-28, 선생님 화면). 실제 1m 세기와 맞지 않는 값이다.
    var p1 = -59;
    var d = function (n) { return Math.pow(10, (p1 - rssi) / (10 * n)); };
    return { m: r1(d(2.5)), 낮: r1(d(3)), 높: r1(d(2)) };
  }
  function 거리글(m) {
    if (m < 1) return '1m 안';
    if (m < 10) return '약 ' + (Math.round(m * 2) / 2) + 'm';
    if (m <= 50) return '약 ' + (Math.round(m / 5) * 5) + 'm';
    return '50m 넘음';
  }

  return {
    채널: 채널, 거리어림: 거리어림, 거리글: 거리글,
    블루투스: 블루투스, 와이파이: 와이파이, 거리말: 거리말, 주소잇기: 주소잇기, 주소꼴: 주소꼴,
    애플조각: 애플조각, 에어팟읽기: 에어팟읽기, 종류표: 종류표
  };
});
