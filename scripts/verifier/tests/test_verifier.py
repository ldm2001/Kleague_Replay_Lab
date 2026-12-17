from __future__ import annotations
from http.client import HTTPConnection
import json
import math
from pathlib import Path
import tempfile
import threading
import unittest
from scripts.verifier.features import FEATURE_NAMES, extractFeatures, featureVector
from scripts.verifier.labeler import LocalServer, loadDatasetState, makeHandler, saveMatchLabel
from scripts.verifier.train import groupFolds, runTraining
from scripts.verifier.tree import fileDigest, loadModel, predict, saveModel

# 테스트용 단일 UNITS_V4 상호작용 관측 행 생성
def makeRow(
    ms: int,
    *,
    track_a: str = "t1",
    track_b: str = "t2",
    pitch_dist: float | None = 1.0,
    box_gap: float = 0.0,
    height: float = 100.0,
    speed_a: float = 120.0,
    speed_b: float = 110.0,
    tilt_a: float = 10.0,
    tilt_b: float = 10.0,
    wrist_dist: float | None = 60.0,
    elbow: float | None = 150.0,
    limb_gap: float | None = 40.0,
    ball_dist: float | None = 80.0,
    ball_speed: float | None = 150.0,
    box_margin: float | None = -2.0,
    mid_x: float | None = 12.0,
    reproj: float = 3.0,
) -> dict:
    def m(val: float | None, unit: str = "px") -> dict:
        if val is None:
            return {"state": "UNKNOWN", "value": None, "unit": unit, "startMs": ms, "endMs": ms, "reasons": ["MISSING"]}
        return {"state": "MEASURED", "value": float(val), "unit": unit, "startMs": ms, "endMs": ms, "reasons": []}

    return {
        "kind": "INTERACTION_OBSERVATION",
        "schemaVersion": "interaction-observation-v4",
        "startMs": ms,
        "endMs": ms,
        "participantA": {"trackId": track_a},
        "participantB": {"trackId": track_b},
        "measurements": {
            "boxGap": m(box_gap, "px"),
            "aBoxHeight": m(height, "px"),
            "bBoxHeight": m(height, "px"),
            "participantACompensatedSpeed": m(speed_a, "px_per_s"),
            "participantBCompensatedSpeed": m(speed_b, "px_per_s"),
            "aCompensatedRadialSpeedTowardB": m(speed_a * 0.6, "px_per_s"),
            "bCompensatedRadialSpeedTowardA": m(speed_b * 0.4, "px_per_s"),
            "aTorsoTiltAngle": m(tilt_a, "deg"),
            "bTorsoTiltAngle": m(tilt_b, "deg"),
            "aLeftWristToBTorso": m(wrist_dist, "px"),
            "aLeftElbowAngle": m(elbow, "deg"),
            "aLowerLimbToBGap": m(limb_gap, "px"),
            "aFootToBallDistance": m(ball_dist, "px"),
            "ballSpeed": m(ball_speed, "px_per_s"),
            "ballDirectionChange": m(25.0, "deg"),
            "pitchFootDistanceM": m(pitch_dist, "m"),
            "pitchMidX": m(mid_x, "m"),
            "pitchMidY": m(34.0, "m"),
            "penaltyBoxMarginM": m(box_margin, "m"),
            "pitchReprojErrorPx": m(reproj, "px"),
        },
    }


class VerifierUnitTests(unittest.TestCase):

    # 44종 피처 개수·결측 보존·GK 단독 다이빙 vs 실제 태클 분리 확인
    def test_feature_extraction_and_gk_separation(self) -> None:
        self.assertEqual(len(FEATURE_NAMES), 44)
        # 실제 태클 시나리오 (급접근 + 0.6m 밀착 + 직후 급감속 및 55도 낙상 + 휘슬)
        tackle_rows = [
            makeRow(1000, pitch_dist=2.4, box_gap=60, speed_a=200, speed_b=190, tilt_a=8, tilt_b=9),
            makeRow(1200, pitch_dist=1.1, box_gap=15, speed_a=190, speed_b=180, tilt_a=12, tilt_b=14, limb_gap=12),
            makeRow(1400, pitch_dist=0.6, box_gap=0, speed_a=150, speed_b=160, tilt_a=20, tilt_b=32, limb_gap=5),
            makeRow(1600, pitch_dist=0.7, box_gap=0, speed_a=40, speed_b=140, tilt_a=55, tilt_b=18, height=58),
            makeRow(1800, pitch_dist=0.9, box_gap=10, speed_a=20, speed_b=130, tilt_a=62, tilt_b=15, height=52),
        ]
        # 슈팅 후 GK 단독 다이빙 시나리오 (접촉 시점 없음 + 최대 기울기 시점 3D 거리 6.5m + OUTLIER)
        gk_rows = [
            makeRow(2000, track_a="t1", track_b="gk", pitch_dist=8.0, box_gap=180, tilt_a=8, tilt_b=10, ball_dist=10, ball_speed=120),
            makeRow(2200, track_a="t1", track_b="gk", pitch_dist=7.2, box_gap=160, tilt_a=10, tilt_b=25, ball_dist=90, ball_speed=420),
            makeRow(2400, track_a="t1", track_b="gk", pitch_dist=6.5, box_gap=140, tilt_a=12, tilt_b=68, ball_dist=200, ball_speed=480),
        ]
        f_tackle, _ = extractFeatures(
            tackle_rows,
            start_ms=1000,
            end_ms=2000,
            track_teams={"t1": "TEAM_A", "t2": "TEAM_B"},
            whistle_times_ms=[2400],
        )
        f_gk, _ = extractFeatures(
            gk_rows,
            start_ms=2000,
            end_ms=3000,
            track_teams={"t1": "TEAM_A", "gk": "OUTLIER"},
        )
        self.assertEqual(len(featureVector(f_tackle)), 44)
        self.assertLess(f_tackle["min_pitch_m"], 0.8)
        self.assertGreater(f_tackle["post_contact_tilt_deg"], 50.0)
        self.assertGreater(f_tackle["speed_drop_a"], 0.4)
        self.assertEqual(f_tackle["has_whistle"], 1.0)
        self.assertGreater(f_gk["pitch_at_max_tilt_m"], 6.0)
        self.assertEqual(f_gk["close_frames"], 0.0)
        self.assertEqual(f_gk["has_outlier_team"], 1.0)
        self.assertGreater(f_gk["ball_depart_ratio"], 1.0)

    # 동일 팀 쌍 배제와 피치 미측정(UNKNOWN)의 NaN 보존 확인
    def test_same_team_skip_and_nan_preservation(self) -> None:
        rows = [
            makeRow(1000, track_a="a1", track_b="a2", pitch_dist=0.5, box_gap=0),
            makeRow(1000, track_a="a1", track_b="b1", pitch_dist=None, box_gap=10, reproj=15.0),
        ]
        feats, meta = extractFeatures(
            rows,
            start_ms=900,
            end_ms=1200,
            track_teams={"a1": "TEAM_A", "a2": "TEAM_A", "b1": "TEAM_B"},
        )
        self.assertEqual(meta["pair"], ["a1", "b1"])
        self.assertIsNone(feats["min_pitch_m"])
        vec = featureVector(feats)
        self.assertTrue(math.isnan(vec[FEATURE_NAMES.index("min_pitch_m")]))

    # 순수 JSON 트리 저장·해시 검증·결측 분기·상위 근거 기여도 확인
    def test_tree_runtime_and_hash_guard(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "model.json"
            trees = [
                {
                    "feature": FEATURE_NAMES.index("min_pitch_m"),
                    "threshold": 1.2,
                    "defaultLeft": False,
                    "nodeValue": 0.0,
                    "left": {"leaf": 1.5},
                    "right": {"leaf": -1.2},
                }
            ]
            digest = saveModel(path, trees=trees, base_score=0.0, learning_rate=1.0, threshold=0.5)
            model = loadModel(path, expected_sha256=digest)
            close_res = predict(model, {"min_pitch_m": 0.7})
            far_res = predict(model, {"min_pitch_m": 3.5})
            nan_res = predict(model, {"min_pitch_m": None})
            self.assertGreater(close_res["reviewScore"], 0.75)
            self.assertLess(far_res["reviewScore"], 0.30)
            self.assertEqual(nan_res["reviewScore"], far_res["reviewScore"])
            self.assertEqual(close_res["topReasons"][0]["feature"], "min_pitch_m")
            with self.assertRaises(ValueError):
                loadModel(path, expected_sha256="0" * 64)

    # 경기 단위 LOMO-CV 데이터 누수 차단과 다경기 학습·JSON 내보내기 정합성 확인
    def test_lomo_cv_no_leakage_and_training(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # 서로 다른 4개 합성 경기 생성
            for m_idx in range(4):
                sha = f"{m_idx:x}" * 64
                mid = sha[:12]
                obs_dir = root / "matches" / mid / "observations"
                obs_dir.mkdir(parents=True, exist_ok=True)
                for c_idx in range(8):
                    is_pos = c_idx < 4
                    cid = f"cand_{c_idx:03d}"
                    rows = (
                        [
                            makeRow(1000, pitch_dist=1.8, speed_a=200, tilt_a=10),
                            makeRow(1200, pitch_dist=0.55 + 0.05 * c_idx, box_gap=0, speed_a=180, tilt_a=22),
                            makeRow(1500, pitch_dist=0.70, box_gap=0, speed_a=35, speed_b=150, tilt_a=52 + c_idx),
                        ]
                        if is_pos
                        else [
                            makeRow(1000, pitch_dist=3.2 + 0.2 * c_idx, box_gap=80, speed_a=100, tilt_a=8),
                            makeRow(1200, pitch_dist=3.0 + 0.2 * c_idx, box_gap=75, speed_a=98, tilt_a=9),
                            makeRow(1500, pitch_dist=3.4 + 0.2 * c_idx, box_gap=90, speed_a=95, tilt_a=10),
                        ]
                    )
                    feats, meta = extractFeatures(
                        rows,
                        start_ms=1000,
                        end_ms=2000,
                        whistle_times_ms=[1800] if is_pos else [],
                    )
                    (obs_dir / f"{cid}.json").write_text(
                        json.dumps(
                            {
                                "candidateId": cid,
                                "sourceSha256": sha,
                                "startMs": 1000,
                                "endMs": 2000,
                                "meta": meta,
                                "features": feats,
                            }
                        ),
                        encoding="utf-8",
                    )
                    saveMatchLabel(
                        root,
                        match_id=mid,
                        source_sha256=sha,
                        candidate_id=cid,
                        start_ms=1000,
                        end_ms=2000,
                        peak_ms=1200,
                        label="INCIDENT_REVIEW" if is_pos else "CLEAN_PLAY",
                        detail_tag="TACKLE" if is_pos else "SHOT_SAVE_FP",
                    )

            # LOMO-CV 폴드가 동일 경기를 절대 train/val 양쪽에 넣지 않는지 확인
            groups = ["m0", "m0", "m1", "m1", "m2", "m2", "m3", "m3"]
            folds = groupFolds(groups)
            self.assertEqual(len(folds), 4)
            for tr, va in folds:
                self.assertTrue(set(groups[i] for i in tr).isdisjoint(set(groups[i] for i in va)))

            report = runTraining(root, backend="numpy-gbdt")
            self.assertEqual(report["matches"], 4)
            self.assertEqual(report["samples"], 32)
            self.assertGreaterEqual(report["metrics"]["numpy-gbdt"]["auroc"], 0.90)
            # 경기 수가 10경기 미만이므로 운영 승격 게이트는 False 유지
            self.assertFalse(report["promotionGate"]["passed"])
            model_path = Path(report["modelPath"])
            self.assertEqual(fileDigest(model_path), report["modelSha256"])

    # 로컬 라벨링 HTTP API 및 원본 해시 불일치 차단 확인
    def test_labeler_http_and_hash_check(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sha = "a" * 64
            mid = sha[:12]
            match_dir = root / "matches" / mid
            (match_dir / "clips").mkdir(parents=True, exist_ok=True)
            (match_dir / "clips" / "c1.mp4").write_bytes(b"0123456789")
            (match_dir / "manifest.json").write_text(
                json.dumps(
                    {
                        "sourceSha256": sha,
                        "matchId": mid,
                        "sourceName": "sample.mp4",
                        "candidates": [
                            {
                                "candidateId": "c1",
                                "startMs": 1000,
                                "endMs": 5000,
                                "peakMs": 2500,
                                "category": "CONTACT",
                                "reasons": [],
                                "clipRelPath": "clips/c1.mp4",
                                "rowCount": 4,
                                "summary": {},
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            server = LocalServer(("127.0.0.1", 0), makeHandler(root))
            port = server.server_address[1]
            th = threading.Thread(target=server.serve_forever, daemon=True)
            th.start()
            try:
                conn = HTTPConnection("127.0.0.1", port, timeout=5)
                conn.request("GET", "/api/state")
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                st = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(len(st["items"]), 1)

                payload = json.dumps(
                    {
                        "matchId": mid,
                        "sourceSha256": sha,
                        "candidateId": "c1",
                        "startMs": 1000,
                        "endMs": 5000,
                        "peakMs": 2500,
                        "label": "INCIDENT_REVIEW",
                        "detailTag": "TACKLE",
                    }
                ).encode("utf-8")
                conn.request(
                    "POST",
                    "/api/label",
                    body=payload,
                    headers={"Content-Type": "application/json", "Content-Length": str(len(payload))},
                )
                resp = conn.getresponse()
                self.assertEqual(resp.status, 200)
                res = json.loads(resp.read().decode("utf-8"))
                self.assertTrue(res["ok"])

                # Range 요청으로 부분 바이트 응답 확인
                conn.request("GET", f"/clips/{mid}/c1.mp4", headers={"Range": "bytes=2-5", "Connection": "close"})
                resp = conn.getresponse()
                self.assertEqual(resp.status, 206)
                self.assertEqual(resp.read(), b"2345")
                conn.close()
            finally:
                server.shutdown()
                server.server_close()

            reloaded = loadDatasetState(root)
            self.assertEqual(reloaded["items"][0]["label"], "INCIDENT_REVIEW")
            with self.assertRaises(ValueError):
                saveMatchLabel(
                    root,
                    match_id=mid,
                    source_sha256="b" * 64,
                    candidate_id="c1",
                    start_ms=1000,
                    end_ms=5000,
                    peak_ms=2500,
                    label="CLEAN_PLAY",
                )


if __name__ == "__main__":
    unittest.main()
