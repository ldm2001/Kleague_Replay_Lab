from __future__ import annotations
import argparse
from collections.abc import Sequence
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
import json
from pathlib import Path
import re
from typing import Any
from urllib.parse import unquote, urlparse
from . import DEFAULT_DATA_DIR, DETAIL_TAGS, LABEL_CODES

# 안전한 경로 조각 검사 정규식 정의
SAFE_SEGMENT = re.compile(r"^[A-Za-z0-9._-]+$")

# 단일 경기의 저장된 라벨 파일 읽음
def loadMatchLabels(labels_dir: Path, match_id: str) -> dict[str, dict[str, Any]]:
    path = labels_dir / f"{match_id}.json"
    if not path.is_file():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw.get("items")
    if not isinstance(items, dict):
        return {}
    return items

# 단일 경기의 라벨 항목을 원자적으로 디스크에 저장
def saveMatchLabel(
    data_dir: Path,
    *,
    match_id: str,
    source_sha256: str,
    candidate_id: str,
    start_ms: int,
    end_ms: int,
    peak_ms: int,
    label: str,
    detail_tag: str | None = None,
) -> dict[str, Any]:
    if not SAFE_SEGMENT.match(match_id) or not SAFE_SEGMENT.match(candidate_id):
        raise ValueError("LABEL_IDENTIFIER_INVALID")
    if label not in LABEL_CODES:
        raise ValueError("LABEL_CODE_INVALID")
    if detail_tag is not None and detail_tag not in set(DETAIL_TAGS.values()):
        raise ValueError("DETAIL_TAG_INVALID")
    labels_dir = data_dir / "labels"
    labels_dir.mkdir(parents=True, exist_ok=True)
    path = labels_dir / f"{match_id}.json"
    if path.is_file():
        doc = json.loads(path.read_text(encoding="utf-8"))
        if doc.get("sourceSha256") != source_sha256:
            raise ValueError("LABEL_SOURCE_HASH_MISMATCH")
    else:
        doc = {"sourceSha256": source_sha256, "matchId": match_id, "items": {}}
    record = {
        "candidateId": candidate_id,
        "startMs": int(start_ms),
        "endMs": int(end_ms),
        "peakMs": int(peak_ms),
        "label": label,
        "detailTag": detail_tag,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    }
    doc["items"][candidate_id] = record
    tmp = labels_dir / f".{match_id}.json.tmp"
    tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)
    return record

# 데이터 폴더의 모든 경기 매니페스트와 라벨 현황 수집
def loadDatasetState(data_dir: Path) -> dict[str, Any]:
    matches_root = data_dir / "matches"
    labels_dir = data_dir / "labels"
    matches: list[dict[str, Any]] = []
    items: list[dict[str, Any]] = []
    if matches_root.is_dir():
        for child in sorted(matches_root.iterdir()):
            manifest_path = child / "manifest.json"
            if not manifest_path.is_file():
                continue
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            match_id = str(manifest["matchId"])
            source_sha = str(manifest["sourceSha256"])
            labels = loadMatchLabels(labels_dir, match_id)
            matches.append(
                {
                    "matchId": match_id,
                    "sourceSha256": source_sha,
                    "sourceName": manifest.get("sourceName", match_id),
                    "candidateCount": len(manifest.get("candidates") or ()),
                    "labeledCount": len(labels),
                }
            )
            for cand in manifest.get("candidates") or ():
                cid = str(cand["candidateId"])
                lbl = labels.get(cid)
                clip_rel = cand.get("clipRelPath")
                clip_name = Path(clip_rel).name if clip_rel else None
                items.append(
                    {
                        "matchId": match_id,
                        "sourceSha256": source_sha,
                        "sourceName": manifest.get("sourceName", match_id),
                        "candidateId": cid,
                        "startMs": int(cand["startMs"]),
                        "endMs": int(cand["endMs"]),
                        "peakMs": int(cand.get("peakMs", cand["startMs"])),
                        "category": cand.get("category", "OTHER"),
                        "reasons": cand.get("reasons") or [],
                        "rowCount": int(cand.get("rowCount", 0)),
                        "summary": cand.get("summary") or {},
                        "clipUrl": f"/clips/{match_id}/{clip_name}" if clip_name else None,
                        "label": lbl.get("label") if isinstance(lbl, dict) else None,
                        "detailTag": lbl.get("detailTag") if isinstance(lbl, dict) else None,
                    }
                )
    return {"dataDir": str(data_dir), "matches": matches, "items": items}

# 단일 페이지 키보드 라벨링 HTML 인터페이스 반환
def pageHtml() -> str:
    return """<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Replay Lab · 검증기 키보드 라벨러</title>
<style>
  :root { --bg:#0f172a; --card:#1e293b; --line:#334155; --text:#f8fafc; --muted:#94a3b8; --pos:#ef4444; --neg:#3b82f6; --skip:#f59e0b; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif; background:var(--bg); color:var(--text); }
  header { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:12px 20px; border-bottom:1px solid var(--line); background:#0b1220; flex-wrap:wrap; }
  .brand { font-weight:700; font-size:15px; display:flex; align-items:center; gap:10px; }
  .controls { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  select, button { background:var(--card); color:var(--text); border:1px solid var(--line); border-radius:8px; padding:7px 11px; font-size:13px; cursor:pointer; }
  button:hover { border-color:#64748b; }
  .stats { font-size:13px; color:var(--muted); display:flex; gap:12px; align-items:center; }
  .pill { padding:3px 8px; border-radius:999px; font-weight:600; font-size:12px; }
  .pill-pos { background:rgba(239,68,68,.18); color:#fca5a5; }
  .pill-neg { background:rgba(59,130,246,.18); color:#93c5fd; }
  .pill-skip { background:rgba(245,158,11,.18); color:#fcd34d; }
  main { display:grid; grid-template-columns:minmax(0,1.65fr) minmax(320px,1fr); gap:18px; padding:18px 20px; max-width:1440px; margin:0 auto; }
  .panel { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px; }
  video { width:100%; max-height:66vh; border-radius:10px; background:#000; display:block; }
  .bar { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top:12px; flex-wrap:wrap; }
  .time-info { font-size:14px; font-weight:600; color:#e2e8f0; }
  .match-name { font-size:12px; color:var(--muted); margin-top:4px; }
  .actions { display:flex; flex-direction:column; gap:10px; }
  .act-btn { text-align:left; padding:14px 16px; border-radius:12px; border:2px solid var(--line); display:flex; justify-content:space-between; align-items:center; transition:.12s; }
  .act-btn strong { font-size:15px; display:block; }
  .act-btn span { font-size:12px; color:var(--muted); }
  .kbd { font-family:ui-monospace,monospace; font-size:13px; font-weight:700; padding:4px 9px; border-radius:6px; background:#0f172a; border:1px solid #475569; }
  .act-pos.active, .act-pos:hover { border-color:var(--pos); background:rgba(239,68,68,.14); }
  .act-neg.active, .act-neg:hover { border-color:var(--neg); background:rgba(59,130,246,.14); }
  .act-skip.active, .act-skip:hover { border-color:var(--skip); background:rgba(245,158,11,.14); }
  .tags { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
  .tag-btn { font-size:12px; padding:5px 9px; border-radius:999px; }
  .tag-btn.active { border-color:#38bdf8; background:rgba(56,189,248,.18); color:#bae6fd; }
  .metrics { margin-top:14px; padding-top:14px; border-top:1px solid var(--line); }
  .metrics-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:8px; }
  .metric-box { background:#0f172a; border:1px solid var(--line); border-radius:8px; padding:8px 10px; }
  .metric-k { font-size:11px; color:var(--muted); }
  .metric-v { font-size:14px; font-weight:700; margin-top:2px; }
  .nav { display:flex; justify-content:space-between; gap:8px; margin-top:14px; }
  .hint { margin-top:12px; font-size:12px; color:var(--muted); line-height:1.6; }
  .toast { position:fixed; bottom:18px; right:20px; background:#10b981; color:#052e16; font-weight:700; padding:8px 14px; border-radius:10px; font-size:13px; opacity:0; transition:.18s; pointer-events:none; }
  .toast.show { opacity:1; }
  .hidden { display:none; }
  @media (max-width:960px) { main { grid-template-columns:1fr; } }
</style>
</head>
<body>
<header>
  <div class="brand">Replay Lab · 검증기 키보드 라벨러</div>
  <div class="controls">
    <select id="matchFilter"></select>
    <label style="font-size:13px;display:flex;align-items:center;gap:6px;cursor:pointer;">
      <input type="checkbox" id="unlabeledOnly" checked /> 미라벨만 보기
    </label>
    <button id="blindBtn">블라인드 모드 (H)</button>
  </div>
  <div class="stats" id="statsBar">로딩 중...</div>
</header>
<main>
  <section class="panel">
    <video id="player" controls autoplay loop playsinline></video>
    <div class="bar">
      <div>
        <div class="time-info" id="timeInfo">-</div>
        <div class="match-name" id="matchInfo">-</div>
      </div>
      <div style="display:flex;gap:6px;">
        <button id="speedBtn">1.0x (S)</button>
        <button id="replayBtn">다시재생 (R)</button>
      </div>
    </div>
  </section>
  <aside class="panel">
    <div class="actions">
      <button class="act-btn act-pos" data-label="INCIDENT_REVIEW">
        <div><strong>문제 장면 (반칙·충돌·검토)</strong><span>태클·밀기·잡기·핸드볼·PK/프리킥 검토 대상</span></div>
        <span class="kbd">1</span>
      </button>
      <button class="act-btn act-neg" data-label="CLEAN_PLAY">
        <div><strong>정상 경기 (노파울·오탐)</strong><span>정상 슈팅/GK선방·정상 1v1·코너킥·단독낙상</span></div>
        <span class="kbd">2</span>
      </button>
      <button class="act-btn act-skip" data-label="AMBIGUOUS_SKIP">
        <div><strong>애매 · 제외</strong><span>화면 가림·컷 잘림·판단 불가</span></div>
        <span class="kbd">3</span>
      </button>
    </div>
    <div style="margin-top:12px;">
      <div style="font-size:12px;color:var(--muted);">선택 세부 태그 (먼저 누르거나 라벨 직후 지정)</div>
      <div class="tags" id="tagBar"></div>
    </div>
    <div class="metrics" id="metricsPanel">
      <div style="font-size:12px;color:var(--muted);">참고 관측 수치 (H 키로 숨김 가능)</div>
      <div class="metrics-grid" id="metricsGrid"></div>
    </div>
    <div class="nav">
      <button id="prevBtn">← 이전 (Z)</button>
      <span id="cursorText" style="font-size:13px;color:var(--muted);align-self:center;">0 / 0</span>
      <button id="nextBtn">다음 →</button>
    </div>
    <div class="hint">
      단축키: <b>1</b> 문제 · <b>2</b> 정상 · <b>3</b> 제외 · <b>Space</b> 재생/정지 · <b>S</b> 배속(1.0x/0.5x/0.25x) · <b>R</b> 처음부터 · <b>Z/←</b> 이전 · <b>H</b> 수치 숨김
    </div>
  </aside>
</main>
<div class="toast" id="toast">저장됨</div>
<script>
const TAGS = [
  ['t','TACKLE','태클'], ['p','PUSHING','밀기'], ['h','HOLDING','잡기'],
  ['b','HANDBALL','핸드볼'], ['g','GK_CLASH','GK충돌'],
  ['s','SHOT_SAVE_FP','슈팅/선방오탐'], ['c','CORNER_FP','코너킥오탐']
];
const SPEEDS = [1.0, 0.5, 0.25];
let state = { matches: [], items: [] };
let view = [];
let idx = 0;
let speedIdx = 0;
let blind = false;
let pendingTag = null;

const player = document.getElementById('player');
const matchFilter = document.getElementById('matchFilter');
const unlabeledOnly = document.getElementById('unlabeledOnly');
const statsBar = document.getElementById('statsBar');
const timeInfo = document.getElementById('timeInfo');
const matchInfo = document.getElementById('matchInfo');
const metricsPanel = document.getElementById('metricsPanel');
const metricsGrid = document.getElementById('metricsGrid');
const cursorText = document.getElementById('cursorText');
const tagBar = document.getElementById('tagBar');
const speedBtn = document.getElementById('speedBtn');
const toastEl = document.getElementById('toast');

function fmtMs(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2,'0') + ':' + String(s % 60).padStart(2,'0');
}
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  setTimeout(() => toastEl.classList.remove('show'), 900);
}
function renderTags() {
  tagBar.innerHTML = TAGS.map(([k, code, name]) =>
    `<button class="tag-btn ${pendingTag === code ? 'active' : ''}" data-tag="${code}">[${k}] ${name}</button>`
  ).join('');
  tagBar.querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      const code = btn.dataset.tag;
      pendingTag = pendingTag === code ? null : code;
      renderTags();
    };
  });
}
function updateStats() {
  const all = state.items;
  const pos = all.filter(x => x.label === 'INCIDENT_REVIEW').length;
  const neg = all.filter(x => x.label === 'CLEAN_PLAY').length;
  const skip = all.filter(x => x.label === 'AMBIGUOUS_SKIP').length;
  const done = pos + neg + skip;
  statsBar.innerHTML =
    `<span>진행 <b>${done} / ${all.length}</b></span>` +
    `<span class="pill pill-pos">문제 ${pos}</span>` +
    `<span class="pill pill-neg">정상 ${neg}</span>` +
    `<span class="pill pill-skip">제외 ${skip}</span>`;
}
function rebuildView(keepId = null) {
  const mid = matchFilter.value;
  const onlyUn = unlabeledOnly.checked;
  view = state.items.filter(x => (!mid || x.matchId === mid) && (!onlyUn || !x.label));
  if (keepId) {
    const pos = view.findIndex(x => x.matchId + ':' + x.candidateId === keepId);
    idx = pos >= 0 ? pos : Math.min(idx, Math.max(0, view.length - 1));
  } else {
    idx = Math.min(idx, Math.max(0, view.length - 1));
  }
  renderCurrent();
}
function renderCurrent() {
  updateStats();
  document.querySelectorAll('.act-btn').forEach(b => b.classList.remove('active'));
  if (!view.length) {
    player.removeAttribute('src');
    player.load();
    timeInfo.textContent = '남은 미라벨 클립이 없습니다!';
    matchInfo.textContent = '상단 "미라벨만 보기" 체크를 해제하면 기존 라벨을 다시 검수할 수 있습니다.';
    cursorText.textContent = '0 / 0';
    metricsGrid.innerHTML = '';
    return;
  }
  const cur = view[idx];
  pendingTag = cur.detailTag || null;
  renderTags();
  cursorText.textContent = `${idx + 1} / ${view.length}`;
  timeInfo.textContent = `${fmtMs(cur.startMs)} ~ ${fmtMs(cur.endMs)} · 핵심 ${fmtMs(cur.peakMs)}`;
  matchInfo.textContent = `${cur.sourceName} · ${cur.candidateId} · ${cur.category}`;
  if (cur.label) {
    const btn = document.querySelector(`.act-btn[data-label="${cur.label}"]`);
    if (btn) btn.classList.add('active');
  }
  if (cur.clipUrl && player.getAttribute('src') !== cur.clipUrl) {
    player.setAttribute('src', cur.clipUrl);
    player.playbackRate = SPEEDS[speedIdx];
    player.play().catch(() => {});
  }
  const s = cur.summary || {};
  const boxText = s.boxMarginM == null ? '미측정' : (s.boxMarginM <= 0 ? `박스 안 (${s.boxMarginM.toFixed(1)}m)` : `박스 밖 (+${s.boxMarginM.toFixed(1)}m)`);
  const cells = [
    ['최소 3D 거리', s.minPitchM == null ? '미측정' : `${s.minPitchM.toFixed(2)} m`],
    ['근접 상체 기울기', s.contactTiltDeg == null ? '미측정' : `${s.contactTiltDeg.toFixed(1)}°`],
    ['발생 위치', boxText],
    ['근접 프레임 / 관측', `${s.closeFrames ?? 0}f / ${cur.rowCount}행`],
    ['휘슬 감지', s.hasWhistle ? '감지됨' : '없음'],
    ['GK·심판 이상치', s.hasOutlierTeam ? '포함됨' : '일반 선수'],
  ];
  metricsGrid.innerHTML = cells.map(([k, v]) =>
    `<div class="metric-box"><div class="metric-k">${k}</div><div class="metric-v">${v}</div></div>`
  ).join('');
  metricsPanel.classList.toggle('hidden', blind);
}
async function submitLabel(label) {
  if (!view.length) return;
  const cur = view[idx];
  const resp = await fetch('/api/label', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      matchId: cur.matchId,
      sourceSha256: cur.sourceSha256,
      candidateId: cur.candidateId,
      startMs: cur.startMs,
      endMs: cur.endMs,
      peakMs: cur.peakMs,
      label,
      detailTag: pendingTag
    })
  });
  if (!resp.ok) { showToast('저장 실패'); return; }
  cur.label = label;
  cur.detailTag = pendingTag;
  pendingTag = null;
  showToast(label === 'INCIDENT_REVIEW' ? '문제 장면 저장' : (label === 'CLEAN_PLAY' ? '정상 경기 저장' : '제외 저장'));
  if (unlabeledOnly.checked) {
    rebuildView();
  } else {
    idx = Math.min(view.length - 1, idx + 1);
    renderCurrent();
  }
}
document.querySelectorAll('.act-btn').forEach(btn => {
  btn.onclick = () => submitLabel(btn.dataset.label);
});
document.getElementById('prevBtn').onclick = () => { if (idx > 0) { idx--; renderCurrent(); } };
document.getElementById('nextBtn').onclick = () => { if (idx < view.length - 1) { idx++; renderCurrent(); } };
document.getElementById('replayBtn').onclick = () => { player.currentTime = 0; player.play().catch(() => {}); };
speedBtn.onclick = () => {
  speedIdx = (speedIdx + 1) % SPEEDS.length;
  player.playbackRate = SPEEDS[speedIdx];
  speedBtn.textContent = `${SPEEDS[speedIdx]}x (S)`;
};
document.getElementById('blindBtn').onclick = () => { blind = !blind; metricsPanel.classList.toggle('hidden', blind); };
matchFilter.onchange = () => rebuildView();
unlabeledOnly.onchange = () => rebuildView();
window.addEventListener('keydown', (ev) => {
  if (ev.target && ['INPUT','SELECT','TEXTAREA'].includes(ev.target.tagName)) return;
  const k = ev.key.toLowerCase();
  if (k === '1') { ev.preventDefault(); submitLabel('INCIDENT_REVIEW'); }
  else if (k === '2') { ev.preventDefault(); submitLabel('CLEAN_PLAY'); }
  else if (k === '3') { ev.preventDefault(); submitLabel('AMBIGUOUS_SKIP'); }
  else if (k === ' ') { ev.preventDefault(); player.paused ? player.play() : player.pause(); }
  else if (k === 's') { ev.preventDefault(); speedBtn.click(); }
  else if (k === 'r') { ev.preventDefault(); player.currentTime = 0; player.play().catch(() => {}); }
  else if (k === 'h') { ev.preventDefault(); document.getElementById('blindBtn').click(); }
  else if (k === 'z' || ev.key === 'ArrowLeft') { ev.preventDefault(); if (idx > 0) { idx--; renderCurrent(); } }
  else if (ev.key === 'ArrowRight') { ev.preventDefault(); if (idx < view.length - 1) { idx++; renderCurrent(); } }
  else {
    const found = TAGS.find(([tk]) => tk === k);
    if (found) { pendingTag = pendingTag === found[1] ? null : found[1]; renderTags(); }
  }
});
async function boot() {
  const resp = await fetch('/api/state');
  state = await resp.json();
  matchFilter.innerHTML = `<option value="">전체 경기 (${state.matches.length})</option>` +
    state.matches.map(m => `<option value="${m.matchId}">${m.sourceName} (${m.labeledCount}/${m.candidateCount})</option>`).join('');
  renderTags();
  rebuildView();
}
boot();
</script>
</body>
</html>
"""

# 로컬 키보드 라벨링 HTTP 요청 처리기 생성
def makeHandler(data_dir: Path) -> type[BaseHTTPRequestHandler]:
    resolved_root = data_dir.expanduser().resolve()

    class LabelerHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        # 기본 요청 로그 출력 억제
        def log_message(self, format: str, *args: Any) -> None:
            return

        # JSON 응답 전송
        def sendJson(self, status: int, payload: Any) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        # HTML5 비디오 탐색용 Range 요청 포함 MP4 전송
        def sendClip(self, match_id: str, filename: str) -> None:
            if not SAFE_SEGMENT.match(match_id) or not SAFE_SEGMENT.match(filename):
                self.send_error(HTTPStatus.BAD_REQUEST)
                return
            clip_path = (resolved_root / "matches" / match_id / "clips" / filename).resolve()
            if not clip_path.is_relative_to(resolved_root) or not clip_path.is_file():
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            size = clip_path.stat().st_size
            range_hdr = self.headers.get("Range")
            start = 0
            end = size - 1
            status = HTTPStatus.OK
            if range_hdr and range_hdr.startswith("bytes="):
                spec = range_hdr.replace("bytes=", "", 1).split(",")[0].strip()
                parts = spec.split("-")
                if parts[0]:
                    start = int(parts[0])
                if len(parts) > 1 and parts[1]:
                    end = min(size - 1, int(parts[1]))
                if start >= size or start > end:
                    self.send_error(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    return
                status = HTTPStatus.PARTIAL_CONTENT
            length = end - start + 1
            self.send_response(status)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(length))
            if status == HTTPStatus.PARTIAL_CONTENT:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            with clip_path.open("rb") as stream:
                stream.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = stream.read(min(65_536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)

        # 정적 페이지·상태 API·클립 조회 처리
        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = unquote(parsed.path)
            if path in ("/", "/index.html"):
                body = pageHtml().encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if path == "/api/state":
                self.sendJson(HTTPStatus.OK, loadDatasetState(resolved_root))
                return
            if path.startswith("/clips/"):
                parts = [p for p in path.split("/") if p]
                if len(parts) == 3:
                    self.sendClip(parts[1], parts[2])
                    return
            self.send_error(HTTPStatus.NOT_FOUND)

        # 클립 라벨 저장 요청 처리
        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            if parsed.path != "/api/label":
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length <= 0 or length > 65_536:
                    self.sendJson(HTTPStatus.BAD_REQUEST, {"error": "INVALID_BODY"})
                    return
                raw = json.loads(self.rfile.read(length).decode("utf-8"))
                saved = saveMatchLabel(
                    resolved_root,
                    match_id=str(raw["matchId"]),
                    source_sha256=str(raw["sourceSha256"]),
                    candidate_id=str(raw["candidateId"]),
                    start_ms=int(raw["startMs"]),
                    end_ms=int(raw["endMs"]),
                    peak_ms=int(raw["peakMs"]),
                    label=str(raw["label"]),
                    detail_tag=raw.get("detailTag"),
                )
                self.sendJson(HTTPStatus.OK, {"ok": True, "record": saved})
            except (KeyError, ValueError, json.JSONDecodeError) as error:
                self.sendJson(HTTPStatus.BAD_REQUEST, {"error": str(error)})

    return LabelerHandler

# 역방향 DNS 조회 지연을 피하는 로컬 전용 HTTP 서버 선언
class LocalServer(ThreadingHTTPServer):
    daemon_threads = True

    # 소켓 바인딩 시 getfqdn 호출 없이 로컬 호스트명 고정
    def server_bind(self) -> None:
        super(HTTPServer, self).server_bind()
        host, port = self.server_address[:2]
        self.server_name = str(host)
        self.server_port = int(port)

# 명령행 진입점 실행
def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Local keyboard labeling UI for Replay Lab verifier")
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR, help="External dataset directory")
    parser.add_argument("--port", type=int, default=8765, help="Localhost port")
    args = parser.parse_args(argv)
    data_dir = args.data_dir.expanduser().resolve()
    server = LocalServer(("127.0.0.1", args.port), makeHandler(data_dir))
    print(f"Replay Lab Labeler running at http://127.0.0.1:{args.port} (data={data_dir})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
