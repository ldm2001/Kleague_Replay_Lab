"""HRNetV2-W48 inference backbone derived from Microsoft HRNet-Image-Classification (MIT License).

Copyright (c) Microsoft. Licensed under the MIT License.
Modified for inference-only pitch keypoint and line heatmaps in Replay Lab.
"""
from __future__ import annotations
from typing import Any

# 배치 정규화 모멘텀 상수 정의
_BN_MOMENTUM = 0.1
# HRNetV2-W48 단계별 모듈·가지·블록·채널 구조 정의
_W48_STAGES = (
    (1, 2, (4, 4), (48, 96)),
    (4, 3, (4, 4, 4), (48, 96, 192)),
    (3, 4, (4, 4, 4, 4), (48, 96, 192, 384)),
)

# 추론 전용 HRNetV2-W48 모델 생성
def hrnetModel(channels: int, *, sigmoid: bool = False) -> Any:
    import torch
    import torch.nn as nn
    import torch.nn.functional as F

    # 기본 잔차 블록 선언
    class BasicBlock(nn.Module):
        expansion = 1

        # 두 개의 3x3 합성곱 계층 구성
        def __init__(
            self, inplanes: int, planes: int, stride: int = 1, downsample: Any = None
        ) -> None:
            super().__init__()
            self.conv1 = nn.Conv2d(inplanes, planes, 3, stride=stride, padding=1, bias=False)
            self.bn1 = nn.BatchNorm2d(planes, momentum=_BN_MOMENTUM)
            self.relu = nn.ReLU(inplace=True)
            self.conv2 = nn.Conv2d(planes, planes, 3, stride=1, padding=1, bias=False)
            self.bn2 = nn.BatchNorm2d(planes, momentum=_BN_MOMENTUM)
            self.downsample = downsample
            self.stride = stride

        # 잔차 연결 순전파 계산
        def forward(self, x: Any) -> Any:
            residual = x
            out = self.relu(self.bn1(self.conv1(x)))
            out = self.bn2(self.conv2(out))
            if self.downsample is not None:
                residual = self.downsample(x)
            return self.relu(out + residual)

    # 병목 잔차 블록 선언
    class Bottleneck(nn.Module):
        expansion = 4

        # 1x1·3x3·1x1 병목 합성곱 계층 구성
        def __init__(
            self, inplanes: int, planes: int, stride: int = 1, downsample: Any = None
        ) -> None:
            super().__init__()
            self.conv1 = nn.Conv2d(inplanes, planes, 1, bias=False)
            self.bn1 = nn.BatchNorm2d(planes, momentum=_BN_MOMENTUM)
            self.conv2 = nn.Conv2d(planes, planes, 3, stride=stride, padding=1, bias=False)
            self.bn2 = nn.BatchNorm2d(planes, momentum=_BN_MOMENTUM)
            self.conv3 = nn.Conv2d(planes, planes * self.expansion, 1, bias=False)
            self.bn3 = nn.BatchNorm2d(planes * self.expansion, momentum=_BN_MOMENTUM)
            self.relu = nn.ReLU(inplace=True)
            self.downsample = downsample
            self.stride = stride

        # 병목 잔차 연결 순전파 계산
        def forward(self, x: Any) -> Any:
            residual = x
            out = self.relu(self.bn1(self.conv1(x)))
            out = self.relu(self.bn2(self.conv2(out)))
            out = self.bn3(self.conv3(out))
            if self.downsample is not None:
                residual = self.downsample(x)
            return self.relu(out + residual)

    # 다중 해상도 분기 융합 모듈 선언
    class HighResolutionModule(nn.Module):

        # 분기별 잔차 블록과 교차 해상도 융합 계층 구성
        def __init__(
            self,
            num_branches: int,
            num_blocks: tuple[int, ...],
            num_inchannels: list[int],
            num_channels: tuple[int, ...],
        ) -> None:
            super().__init__()
            self.num_inchannels = list(num_inchannels)
            self.num_branches = num_branches
            self.branches = nn.ModuleList(
                self._branch(i, num_blocks[i], num_channels[i]) for i in range(num_branches)
            )
            self.fuse_layers = self._fuse()
            self.relu = nn.ReLU(inplace=True)

        # 단일 해상도 분기 블록 순차 구성
        def _branch(self, index: int, blocks: int, width: int) -> Any:
            downsample = None
            in_ch = self.num_inchannels[index]
            if in_ch != width:
                downsample = nn.Sequential(
                    nn.Conv2d(in_ch, width, 1, stride=1, bias=False),
                    nn.BatchNorm2d(width, momentum=_BN_MOMENTUM),
                )
            layers = [BasicBlock(in_ch, width, 1, downsample)]
            self.num_inchannels[index] = width
            for _ in range(1, blocks):
                layers.append(BasicBlock(width, width))
            return nn.Sequential(*layers)

        # 모든 해상도 분기 쌍의 업샘플 및 다운샘플 융합 계층 구성
        def _fuse(self) -> Any:
            fuse_layers = []
            for i in range(self.num_branches):
                row = []
                for j in range(self.num_branches):
                    if j > i:
                        row.append(
                            nn.Sequential(
                                nn.Conv2d(
                                    self.num_inchannels[j],
                                    self.num_inchannels[i],
                                    1,
                                    1,
                                    0,
                                    bias=False,
                                ),
                                nn.BatchNorm2d(self.num_inchannels[i], momentum=_BN_MOMENTUM),
                            )
                        )
                    elif j == i:
                        row.append(None)
                    else:
                        steps = []
                        for k in range(i - j):
                            out_ch = (
                                self.num_inchannels[i]
                                if k == i - j - 1
                                else self.num_inchannels[j]
                            )
                            step = [
                                nn.Conv2d(self.num_inchannels[j], out_ch, 3, 2, 1, bias=False),
                                nn.BatchNorm2d(out_ch, momentum=_BN_MOMENTUM),
                            ]
                            if k < i - j - 1:
                                step.append(nn.ReLU(inplace=True))
                            steps.append(nn.Sequential(*step))
                        row.append(nn.Sequential(*steps))
                fuse_layers.append(nn.ModuleList(row))
            return nn.ModuleList(fuse_layers)

        # 다중 해상도 분기별 특징 추출과 상호 융합 수행
        def forward(self, xs: list[Any]) -> list[Any]:
            for i in range(self.num_branches):
                xs[i] = self.branches[i](xs[i])
            fused = []
            for i in range(len(self.fuse_layers)):
                y = xs[0] if i == 0 else self.fuse_layers[i][0](xs[0])
                for j in range(1, self.num_branches):
                    if i == j:
                        y = y + xs[j]
                    elif j > i:
                        y = y + F.interpolate(
                            self.fuse_layers[i][j](xs[j]),
                            size=(xs[i].shape[2], xs[i].shape[3]),
                            mode="bilinear",
                        )
                    else:
                        y = y + self.fuse_layers[i][j](xs[j])
                fused.append(self.relu(y))
            return fused

    # HRNetV2-W48 전체 추론 신경망 선언
    class HrnetW48(nn.Module):

        # 스템과 4단계 다중 해상도 본체 및 히트맵 헤드 구성
        def __init__(self, out_channels: int, use_sigmoid: bool) -> None:
            super().__init__()
            self.conv1 = nn.Conv2d(3, 64, 3, stride=2, padding=1, bias=False)
            self.bn1 = nn.BatchNorm2d(64, momentum=_BN_MOMENTUM)
            self.conv2 = nn.Conv2d(64, 64, 3, stride=2, padding=1, bias=False)
            self.bn2 = nn.BatchNorm2d(64, momentum=_BN_MOMENTUM)
            self.relu = nn.ReLU(inplace=True)
            self.layer1 = self._bottleneckStage(64, 64, 4)

            m2, b2, blk2, ch2 = _W48_STAGES[0]
            self.transition1 = self._transition([256], list(ch2))
            self.stage2, pre = self._stage(m2, b2, blk2, list(ch2), ch2)

            m3, b3, blk3, ch3 = _W48_STAGES[1]
            self.transition2 = self._transition(pre, list(ch3))
            self.stage3, pre = self._stage(m3, b3, blk3, list(ch3), ch3)

            m4, b4, blk4, ch4 = _W48_STAGES[2]
            self.transition3 = self._transition(pre, list(ch4))
            self.stage4, pre = self._stage(m4, b4, blk4, list(ch4), ch4)

            self.upsample = nn.Upsample(scale_factor=2, mode="nearest")
            head_in = sum(pre) + 64
            activation: Any = nn.Sigmoid() if use_sigmoid else nn.Softmax(dim=1)
            self.head = nn.Sequential(
                nn.Sequential(
                    nn.Conv2d(head_in, head_in, kernel_size=1),
                    nn.BatchNorm2d(head_in, momentum=_BN_MOMENTUM),
                    nn.ReLU(inplace=True),
                    nn.Conv2d(head_in, out_channels, kernel_size=1),
                    activation,
                )
            )

        # 1단계 병목 잔차 계층 묶음 구성
        def _bottleneckStage(self, inplanes: int, planes: int, blocks: int) -> Any:
            downsample = nn.Sequential(
                nn.Conv2d(inplanes, planes * Bottleneck.expansion, 1, stride=1, bias=False),
                nn.BatchNorm2d(planes * Bottleneck.expansion, momentum=_BN_MOMENTUM),
            )
            layers = [Bottleneck(inplanes, planes, 1, downsample)]
            cur = planes * Bottleneck.expansion
            for _ in range(1, blocks):
                layers.append(Bottleneck(cur, planes))
            return nn.Sequential(*layers)

        # 해상도 단계 전환 계층 구성
        def _transition(self, prev_ch: list[int], cur_ch: list[int]) -> Any:
            prev_n = len(prev_ch)
            layers = []
            for i, width in enumerate(cur_ch):
                if i < prev_n:
                    if width != prev_ch[i]:
                        layers.append(
                            nn.Sequential(
                                nn.Conv2d(prev_ch[i], width, 3, 1, 1, bias=False),
                                nn.BatchNorm2d(width, momentum=_BN_MOMENTUM),
                                nn.ReLU(inplace=True),
                            )
                        )
                    else:
                        layers.append(None)
                else:
                    steps = []
                    for j in range(i + 1 - prev_n):
                        in_ch = prev_ch[-1]
                        out_ch = width if j == i - prev_n else in_ch
                        steps.append(
                            nn.Sequential(
                                nn.Conv2d(in_ch, out_ch, 3, 2, 1, bias=False),
                                nn.BatchNorm2d(out_ch, momentum=_BN_MOMENTUM),
                                nn.ReLU(inplace=True),
                            )
                        )
                    layers.append(nn.Sequential(*steps))
            return nn.ModuleList(layers)

        # 다중 해상도 모듈 반복 단계 구성
        def _stage(
            self,
            num_modules: int,
            num_branches: int,
            num_blocks: tuple[int, ...],
            in_ch: list[int],
            out_ch: tuple[int, ...],
        ) -> tuple[Any, list[int]]:
            modules = []
            cur = list(in_ch)
            for _ in range(num_modules):
                mod = HighResolutionModule(num_branches, num_blocks, cur, out_ch)
                modules.append(mod)
                cur = list(mod.num_inchannels)
            return nn.Sequential(*modules), cur

        # 입력 영상에서 절반 해상도 피치 히트맵 추론
        def forward(self, x: Any) -> Any:
            x = self.conv1(x)
            skip = x.clone()
            x = self.relu(self.bn1(x))
            x = self.relu(self.bn2(self.conv2(x)))
            x = self.layer1(x)

            xs = [t(x) if t is not None else x for t in self.transition1]
            ys = self.stage2(xs)
            xs = [t(ys[-1]) if t is not None else ys[i] for i, t in enumerate(self.transition2)]
            ys = self.stage3(xs)
            xs = [t(ys[-1]) if t is not None else ys[i] for i, t in enumerate(self.transition3)]
            feats = self.stage4(xs)

            h, w = feats[0].size(2), feats[0].size(3)
            merged = torch.cat(
                [
                    feats[0],
                    F.interpolate(feats[1], size=(h, w), mode="bilinear", align_corners=False),
                    F.interpolate(feats[2], size=(h, w), mode="bilinear", align_corners=False),
                    F.interpolate(feats[3], size=(h, w), mode="bilinear", align_corners=False),
                ],
                dim=1,
            )
            up = self.upsample(merged)
            return self.head(torch.cat([up, skip], dim=1))

    return HrnetW48(channels, sigmoid)
