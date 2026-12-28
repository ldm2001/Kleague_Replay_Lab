// 저장소 질의 조각 생성 기능 가져옴
import { sql, type SQL } from "drizzle-orm";
// 이어 붙인 쌍의 판별 제외 표지와 잡기의 막힘 사유 가져옴
import { CARRIED_REASON, IMPEDED_REASON } from "@replay/shared-types";

// 측정 요약의 별칭을 받아 후보의 시각 범위에 드는지 정하는 조건 정의
type RowScope = (row: SQL) => SQL;

// 두 사람의 상체 기울기 중 큰 값이며 측정이 없으면 0
const TILT = sql`greatest(
          coalesce((obs.observation->'measurements'->'aTorsoTiltAngle'->>'value')::double precision, 0),
          coalesce((obs.observation->'measurements'->'bTorsoTiltAngle'->>'value')::double precision, 0)
        )`;

// 피치 보정을 신뢰하는 행만 남기는 지면 발끝 거리
const DISTANCE = sql`case
          when obs.observation->'measurements'->'pitchFootDistanceM'->>'state' = 'MEASURED'
           and obs.observation->'measurements'->'pitchReprojErrorPx'->>'state' = 'MEASURED'
           and (obs.observation->'measurements'->'pitchReprojErrorPx'->>'value')::double precision <= 10.0
          then (obs.observation->'measurements'->'pitchFootDistanceM'->>'value')::double precision
        end`;

// 점 네 개로만 맞춰 오차가 늘 0이라 맞았는지 확인할 점이 없는 피치 거리 조건
const UNPROVEN = sql`(
          ${DISTANCE} is not null
          and (obs.observation->'measurements'->'pitchReprojErrorPx'->>'value')::double precision = 0
        )`;

// 지면 발끝 거리가 가깝거나 거리 측정이 없을 때 상자가 맞닿는 근접 조건
const NEAR = sql`(
          ${DISTANCE} <= 1.2
          or (
            coalesce(obs.observation->'measurements'->'pitchFootDistanceM'->>'state', '') <> 'MEASURED'
            and (obs.observation->'measurements'->'boxGap'->>'value')::double precision <= 2.0
          )
        )`;

// 잡기 감지기가 가설을 붙인 행의 조건
const HOLD = sql`coalesce(
          obs.observation->'actionType'->>'state' = 'HYPOTHESIS'
          and obs.observation->'actionType'->>'value' = 'HOLDING_MOTION',
          false
        )`;

// 잡기를 뺀 행동 가설이나 큰 기울기나 손이 상체에 닿을 거리로 정하는 충격 단서 조건
// 나란히 달린 쌍에도 붙는 잡기 가설은 그 자체로 접촉 근거가 되지 않음
const IMPACT = sql`(
          (
            obs.observation->'actionType'->>'state' = 'HYPOTHESIS'
            and obs.observation->'actionType'->>'value' is distinct from 'HOLDING_MOTION'
          )
          or ${TILT} >= 32.0
          or (
            (obs.observation->'measurements'->'boxGap'->>'value')::double precision <= 2.0
            and ${TILT} >= 20.0
            and obs.observation->'measurements'->'aBoxHeight'->>'state' = 'MEASURED'
            and obs.observation->'measurements'->'bBoxHeight'->>'state' = 'MEASURED'
            and least(
              coalesce((obs.observation->'measurements'->'aLeftWristToBTorso'->>'value')::double precision, 999999),
              coalesce((obs.observation->'measurements'->'aRightWristToBTorso'->>'value')::double precision, 999999),
              coalesce((obs.observation->'measurements'->'bLeftWristToATorso'->>'value')::double precision, 999999),
              coalesce((obs.observation->'measurements'->'bRightWristToATorso'->>'value')::double precision, 999999)
            ) / nullif(((obs.observation->'measurements'->'aBoxHeight'->>'value')::double precision
                + (obs.observation->'measurements'->'bBoxHeight'->>'value')::double precision) / 2.0, 0) <= 0.16
          )
        )`;

// 잡기 방향에서 잡힌 쪽의 추적 식별자
const HELD = sql`case
          when not ${HOLD} then null
          when obs.observation->'direction'->>'value' = 'A_TO_B'
          then obs.observation->'participantB'->>'trackId'
          when obs.observation->'direction'->>'value' = 'B_TO_A'
          then obs.observation->'participantA'->>'trackId'
        end`;

// 상체가 크게 기운 첫째 참여자의 추적 식별자
const DOWN_A = sql`case
          when (obs.observation->'measurements'->'aTorsoTiltAngle'->>'value')::double precision >= 32.0
          then obs.observation->'participantA'->>'trackId'
        end`;

// 상체가 크게 기운 둘째 참여자의 추적 식별자
const DOWN_B = sql`case
          when (obs.observation->'measurements'->'bTorsoTiltAngle'->>'value')::double precision >= 32.0
          then obs.observation->'participantB'->>'trackId'
        end`;

// 최신 인식 실행이 찾은 휘슬의 시작 시각 질의 생성
export const whistleRows = (analysisId: string, now: string): SQL => sql`
        select (cue->>'startMs')::int as start_ms
        from (
          select summary->'audio'->'cues' as cues
          from analysis_perception_runs
          where analysis_id = ${analysisId}
            and expires_at > ${now}
          order by created_at desc, id desc
          limit 1
        ) as latest_run,
        jsonb_array_elements(coalesce(latest_run.cues, '[]'::jsonb)) as cue
        where cue->>'kind' is null or upper(cue->>'kind') like '%WHISTLE%'`;

// 측정 행마다 시각과 표지와 접촉 조건만 남긴 요약 질의 생성
// 빈 객체 결합으로 압축을 한 번만 풀고 offset 0으로 조건마다 다시 푸는 계획을 막음
export const measuredRows = (analysisId: string, now: string): SQL => sql`
        select obs.id,
               (obs.observation->>'startMs')::int as start_ms,
               (obs.observation->>'endMs')::int as end_ms,
               coalesce(obs.observation->'actionType'->'reasons' ? ${CARRIED_REASON}, false) as carried,
               ${UNPROVEN} as unproven,
               ${NEAR} as near,
               ${IMPACT} as impact,
               ${DISTANCE} as distance,
               ${TILT} as tilt,
               ${HOLD} as hold,
               coalesce(obs.observation->'actionType'->'reasons' ? ${IMPEDED_REASON}, false) as impeded,
               ${HELD} as held,
               ${DOWN_A} as down_a,
               ${DOWN_B} as down_b
        from (
          select source.id, source.observation || '{}'::jsonb as observation
          from analysis_incident_observations as source
          where source.analysis_id = ${analysisId}
            and source.expires_at > ${now}
          offset 0
        ) as obs`;

// 후보 구간과 겹치는 직접 관측 행의 조건 생성하며 이어 붙인 쌍은 제외
export const directScope: RowScope = (row) => sql`(
                  ${row}.end_ms >= cue_scope.obs_start_ms
                  and ${row}.start_ms <= cue_scope.obs_end_ms
                  and not ${row}.carried
                )`;

// 표본 시각이 후보 구간 안에 드는 행의 조건 생성하며 이어 붙인 쌍도 포함
// 틀려도 드러나지 않는 피치 거리의 행은 접촉 근거에서 제외
const sampleScope: RowScope = (row) => sql`(
                  ${row}.end_ms between cue_scope.obs_start_ms and cue_scope.obs_end_ms
                  and not ${row}.unproven
                )`;

// 근접 뒤 1초 안에 인접 쌍의 상체 기울기가 뒤따른 근접 행 수 집계 생성
export const fallFrames = (scope: RowScope): SQL => sql`count(*) filter (
                  where obs.distance <= 1.2
                    and exists (
                      select 1
                      from measured as fall
                      where ${scope(sql.raw("fall"))}
                        and fall.end_ms between obs.end_ms and obs.end_ms + 1000
                        and fall.distance <= 2.5
                        and fall.tilt >= 20.0
                    )
                )`;

// 잡기 표지 행의 막힘과 뒤따른 넘어짐과 휘슬 및 그 쌍의 위치를 모은 지표 항목
// 넘어짐은 이어 붙인 쌍도 포함해 잡힌 상대 본인의 기울기만 집계
export const HOLD_METRIC = sql`'holdImpededFrames', count(*) filter (where obs.hold and obs.impeded)::int,
                'holdFallFrames', (
                  select count(distinct fall.end_ms)::int
                  from measured as grip
                  join measured as fall
                    on grip.held in (fall.down_a, fall.down_b)
                   and fall.end_ms between grip.end_ms and grip.end_ms + 1000
                  where grip.hold
                    and ${directScope(sql.raw("grip"))}
                ),
                'holdWhistleMs', min((
                  select min(whistle.start_ms)
                  from whistle
                  where whistle.start_ms between obs.end_ms and obs.end_ms + 3000
                )) filter (where obs.hold),
                'holdPitchDistM', min(obs.distance) filter (where obs.hold),
                'holdBoxMarginM', percentile_cont(0.5) within group (order by
                  case
                    when obs.observation->'measurements'->'penaltyBoxMarginM'->>'state' = 'MEASURED'
                     and obs.distance is not null
                     and obs.hold
                    then (obs.observation->'measurements'->'penaltyBoxMarginM'->>'value')::double precision
                  end
                )`;

// 이어 붙인 쌍까지 더해 후보 구간의 접촉 시각과 거리를 다시 센 지표 질의
export const CONTACT_METRIC = sql`(select jsonb_build_object(
                'closeContactFrames', count(*) filter (where obs.near and obs.impact)::int,
                'contactFallFrames', ${fallFrames(sampleScope)},
                'contactMinMs', min(obs.end_ms) filter (where obs.near and obs.impact),
                'contactMaxMs', max(obs.end_ms) filter (where obs.near and obs.impact),
                'minPitchDistM', min(obs.distance)
              )
              from measured as obs
              where ${sampleScope(sql.raw("obs"))}
              having count(*) > 0)`;
