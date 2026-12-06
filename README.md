# 시험 신호 탐지기 (Android 버전)

기존 Windows용 `Exam Signal Detector (v0.6.1)`(Made by ool-man, Daewon High School)의 판별 로직과 화면을 그대로 안드로이드 앱(Kotlin + WebView)으로 이식한 프로젝트입니다.

## 안드로이드 스튜디오 없이 APK 빌드하는 방법 (GitHub Actions)
1. [GitHub 새 저장소 만들기](https://github.com/new)에서 빈 저장소(Repository)를 생성합니다.
2. 압축을 푼 폴더 안의 모든 파일(`.github` 폴더 포함)을 저장소에 업로드합니다.
3. 저장소 상단의 **Actions** 탭을 열면 `Build Android APK`가 자동 실행됩니다. (약 2~3분 소요)
4. 완료된 항목을 클릭해 하단 **Artifacts → ExamSignalDetector-APK**를 다운로드하고 압축을 풀면 `app-debug.apk`를 얻을 수 있습니다.

## 스마트폰 설치 후 필수 설정
- **위치(GPS) 및 블루투스 켜기**: 안드로이드 정책상 위치(GPS)가 켜져 있어야 BLE/Wi-Fi 스캔이 작동합니다.
- **Wi-Fi 스캔 제한 끄기**: `[설정 → 개발자 옵션 → Wi-Fi 스캔 제한]`을 **끄기(OFF)**로 설정해야 실시간 스캔이 정상 작동합니다.
