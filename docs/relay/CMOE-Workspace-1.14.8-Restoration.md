# CMOE Workspace 1.14.8 복구·통합 릴레이

기준일: 2026-11-12  
작업 브랜치: `codex/restore-cmoe-workspace-1.14.8`  
기준 설치본: `C:/Users/user/Desktop/cmoe작업/설문조사로직/CMOE-Workspace-Setup-1.14.8-Windows.exe`

## 복구 기준

- 제품명: CMOE Workspace
- 설치본 파일 버전: `1.14.8`
- 크기: `113,683,351` bytes
- SHA-256: `DD6FD1F95FCB9969AE7536D4A45C04BAF8DC47C69B7ED6A2E119C1F48D8B7A7E`
- Windows 서명: `NotSigned`
- 복구 방법: 설치하지 않고 NSIS 페이로드와 `resources/app.asar`를 정적으로 추출한다.
- 식별자·사용자 데이터 위치·OAuth 자료는 변경하지 않는다.

## 확인된 문제

기존 GitHub 브랜치의 Workspace 최신 소스는 1.2.0 계열이며, 사용자가 마지막으로 사용한 1.14.8보다 오래되었다. 잘못된 기준에서 만든 1.3.0은 기능 추가판이 아니라 사실상 다운그레이드다.

정적 비교 결과:

- 1.14.8 화면 ID 757개, 기존 Git 소스 314개
- 기존 Git 소스에 없는 1.14.8 화면 ID 462개
- 독립 문서 편집, 전체/프로젝트 캘린더, 완전한 Forms 편집, 가이드, 고급 가져오기·로그인·시간대 UI와 관련 백엔드가 빠져 있다.

## 반드시 보존할 1.14.8 기능군

- 명단·작업표·일정표의 Excel식 편집과 우클릭 셀 작업
- 프로젝트 명단, 단계·반별 명단, 공용 명단 연동
- 일정 자동 편성, 사람 중심 재조정, 프로젝트·전체 캘린더
- Google Forms 질문 편집, 템플릿, 미리보기, 가져오기·복사
- Zoom 및 Gmail Flow 연동
- 문서 변환, 합치기, 나누기, Excel 중복 정리·비교
- PPTX 템플릿 기반 문서 일괄 생성과 명단 연결
- 가이드 라이브러리와 단계별 화면 안내
- 계정 브라우저 선택, 시간대, 가져오기 미리보기와 진행률
- 시작 실패·네트워크 제한·인증정보 보호·웹 콘텐츠 보안 처리

## 이번 통합에서 추가할 항목

- 예약발송 실행 방식 선택 제거
- 모든 신규 예약발송을 Apps Script 온라인 큐로 등록
- Gmail 초안을 먼저 생성하고, Apps Script 시간 트리거가 발송
- 기존 로컬 예약 기록은 삭제하지 않고 보존
- 1.14.8 UI를 재배치하거나 축소하지 않고 연결 설정만 기존 설정 화면에 추가
- 설치 유지관리 화면, 사용자 데이터 유지, 검증형 앱 업데이트
- 버전은 `1.14.8`보다 높은 숫자로 발행

## 복구 소스 매핑

- `app.asar` 루트 → `workspace/` UI·핵심 소스
- `app.asar/desktop` → `workspace/desktop/`
- `app.asar/extensions` → `workspace/extensions/`
- `resources/gmail-flow` → 루트 Gmail Flow와 비교 후 선별 복구
- `resources/office-tools` → 문서 처리용 패키징 리소스
- `resources/browser-tools` → 브라우저 선택용 패키징 리소스
- `resources/vendor/node_modules` → 잠금 파일과 비교 검증용이며 그대로 Git에 커밋하지 않음

## 작업 체크리스트

- [x] 기준 설치본 메타데이터·해시 확인
- [x] NSIS와 `app.asar` 정적 추출
- [x] Git 원격 브랜치·태그에 1.14.8 소스가 없음을 확인
- [x] 복구 전용 브랜치 생성
- [x] 1.14.8 소스와 리소스 복원
- [x] 패키징 설정·의존성 재구성
- [x] 1.14.8 원본 기능 스모크 기준 복구
- [x] 온라인 단일 예약발송 이식
- [x] 설치 유지관리·앱 업데이트 이식
- [x] 기능·DOM·IPC·패키징 리소스 전수 대조
- [x] 개발 스모크·통합 테스트·패키징 검증
- [x] 1.15.0·1.15.1 과거 설치형·휴대형 검증 기록
- [x] 1.15.2부터 설치형 단일 배포로 전환
- [x] Git 커밋 생성 (`c09f5b9`)
- [x] 원격 브랜치 `origin/codex/restore-cmoe-workspace-1.14.8` 푸시

## 아직 검증하지 않은 항목

- 실제 Google 계정의 Apps Script 시간 트리거 도달 발송은 계정 승인 후 별도 검증이 필요하다.
- 외부 Windows PC에서 1.14.8 위에 1.15.2를 설치하는 대화형 업데이트와 백업 복원은 아직 실행하지 않았다.
- Windows 코드 서명 인증서가 없어 두 EXE는 `NotSigned`이다.
- Cresero 운영 업데이트 피드와 다운로드 페이지 게시는 이번 요청 범위에서 수행하지 않았다.

## 복구·통합 분석 결과

- 추출한 1.14.8 `app.asar` 기준 복원 누락 파일: 0개
- 원본과 달라진 핵심 파일: `workspace/app.js`, `workspace/index.html`, `workspace/desktop/main.js`, `workspace/desktop/preload.js`
- 위 4개는 예약발송 설정·앱 업데이트 UI/IPC를 의도적으로 추가한 파일이다.
- `office-tools` 4개, `browser-tools` 1개는 설치본 페이로드와 해시가 모두 일치한다.
- 개발 Electron 스모크: 통과. Forms, 계정 로그인, 프로젝트 달력, 문서 변환·분할·편집, PPTX, 일정·명단·Gmail, 가이드 11개/215단계를 확인했다.
- Workspace·Gmail Flow·Apps Script 통합 테스트: 전체 통과.
- 패키징 사전검사: ExcelJS 4.4.0, 문서/달력 확장, OAuth 릴리스 설정, 온라인 예약 클라이언 모두 통과.
- 패키지 `app.asar`에 문서 편집기, 프로젝트 달력, 업데이터, Google OAuth 릴리스 설정이 포함되었고 Gmail Flow 리소스에 온라인 예약 클라이언이 포함되었다.

## 1.15.0 산출물

| 종류 | 경로 | 크기 | SHA-256 | 서명 |
|---|---|---:|---|---|
| 설치형 | `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.0-Windows.exe` | 111,025,537 bytes | `2887F5014867AA893F87E1D59075DC52363F3E646CFAE6110E0168082370A83C` | NotSigned |
| 휴대형 | `workspace/desktop-dist/CMOE-Workspace-1.15.0-Windows.exe` | 92,633,314 bytes | `6CB6C1F950799730B98E79ECB6731FD1E333BB279E7B21078E03BA1E3C6E38B2` | NotSigned |

## 1.15.1 업데이트·중복 처리 보강

- 업데이트 피드 버전과 GitHub 릴리스 폴더·설치 파일명이 정확히 일치해야 다운로드한다.
- 다운로드 중 취소할 수 있고, 취소·오류 시 `.partial` 파일을 제거한다.
- 보조 프로세스가 시작 PID의 실행 경로를 정확히 확인한 뒤 종료를 기다린다.
- 설치 직전 파일 크기와 SHA-256을 다시 검증하고, 설치 후 EXE `FileVersion`이 예정 버전과 일치할 때만 한 번 재실행한다.
- 설치 관리자는 설치 경로에 속한 제거기만 실행하며, 등록 정보가 손상되면 임의의 명령을 실행하지 않는다.
- 프로그램 바로가기는 같은 경로의 기존 파일을 교체하고 구 명칭 바로가기를 정리해 중복을 남기지 않는다.
- Electron 단일 인스턴스 잠금과 두 번째 실행의 기존 창 복원·포커스 동작을 유지한다.

이 버전의 휴대형은 1.15.2 설치형 단일 배포 결정으로 배포 대상에서 제외했다.

## 1.15.2 설치형 단일 배포·데이터 보존

- `build:windows` 휴대형 스크립트와 `portable` 패키징 설정을 제거했다.
- 빌드 사전검사가 NSIS 설치형 단일 타겟인지 검증한다.
- 버전이 바뀌어 처음 실행할 때 저장 데이터를 읽거나 변환하기 전에 `%APPDATA%/CMOE Workspace Backups`에 별도 스냅샷을 만든다.
- 자동 업데이트는 모든 작업·Gmail 큐·Drive 동기화를 비운 뒤 다시 백업하며, 백업이 실패하면 앱을 종료하거나 설치기를 실행하지 않는다.
- 보존 대상은 Workspace 프로젝트·설정, Windows 보호 계정 자료, 사용자 확장, 문서 편집 자료·템플릿, Gmail Flow 명단·템플릿·예약 이력이다.
- 향후 저장 스키마를 바꾸는 기능은 구 자료 마이그레이션·회귀 테스트·복구 경로 없이 배포하지 않는다.

| 종류 | 경로 | 크기 | SHA-256 | 서명 |
|---|---|---:|---|---|
| 설치형 | `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.2-Windows.exe` | 111,026,062 bytes | `2A6C4C5D5F28FCF1CD9A9B2CB8D8BCF2D2EEE897569A33ED2605CA1B05DF857B` | NotSigned |

## 1.15.3 Google Drive 안전 백업·앱 내부 업데이트

- Drive 동기화 계정의 숨김 앱 데이터 영역에 삭제하지 않는 버전별 안전 백업을 만든다.
- 프로젝트·명단·메일 양식/이력·문서 프로필·사용자 문서 템플릿·사용자 확장 파일을 포함한다.
- OAuth 토큰, Google Client Secret, Apps Script 연결 키는 Drive 백업에서 제외하며 새 PC에서 다시 로그인한다.
- 파일별 SHA-256과 전체 payload digest, 허용된 복원 루트, 최대 파일/전체 크기를 검증한다.
- Drive 모드의 자동 업데이트는 로컬 스냅샷과 Drive 안전 백업 중 하나라도 실패하면 설치를 중단한다.
- 앱 시작 1.5초 뒤 고정 업데이트 피드를 확인하고 새 버전이 있으면 업데이트 확인창을 표시한다. 사용자가 업데이트를 누르면 앱 안에서 다운로드·검증·설치·재실행한다.

| 종류 | 경로 | 크기 | SHA-256 | 서명 |
|---|---|---:|---|---|
| 설치형 | `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.3-Windows.exe` | 111,030,235 bytes | `4002EBAC019C8B3CDD324D2C69FBE4E93763F6E4A30FB07A84FDD2E030B1D25D` | NotSigned |

## 다음 작업자 릴레이 목록

1. 실제 Google 계정에서 Apps Script 웹 앱을 배포하고 Gmail 발신 계정 일치·예약 도달 발송·취소·상태 동기화를 확인한다.
2. 분리된 Windows 테스트 PC/VM에 구 설치본을 먼저 설치하고 1.15.3 앱 내부 업데이트·제거·재시작·로컬/Drive 데이터 보존·백업 복원을 검증한다.
3. 코드 서명 인증서를 준비한 후 두 EXE에 서명하고 SmartScreen 표시를 외부 PC에서 확인한다.
4. GitHub Release, Cresero 다운로드, `update.json` 게시를 완료했다. 앱의 실제 업데이트 검사 코드로 운영 피드에서 1.15.1·1.15.2 → 1.15.3 판정과 1.15.3 최신 판정을 확인했다. 외부 PC에서 확인창·설치·재실행 전체 흐름만 별도 검수한다.

## 1.15.29 단조 증가 업데이트

- 외부 PC에서 1.15.28 설치본이 확인되어, 숫자상 더 낮은 1.15.3 대신 1.15.29를 새 운영 버전으로 발행했다.
- 설치된 버전이 같거나 더 최신이면 제거하지 말고 닫으라는 안내를 설치 관리자에 명시했다.
- 운영 피드를 실제 앱 업데이트 코드로 확인한 결과 1.15.28은 1.15.29를 발견하고, 1.15.29와 1.15.30은 다운그레이드하지 않는다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.29-Windows.exe`
- 크기: `111,029,962` bytes
- SHA-256: `8B75D8A11C7B5A9B4B08D67609D4812DA46EB95361063D3B1827E1117BE37976`
- 공개 릴리스와 Cresero 피드 배포를 완료했다. 외부 PC에서 실제 덮어 설치와 사용자 자료 보존만 확인하면 된다.
5. 게시 후 다운로드 본이 로컬 산출물과 크기·SHA-256이 일치하는지 재검증한다.

## 1.15.30 PPTX 일부 글자 일괄 치환 업데이트

- 문서 편집 → PPTX 일괄 만들기에서 미리보기 텍스트 상자를 누른 뒤 원문 중 실제로 바꿀 글자만 드래그해 Excel 열과 연결한다.
- 두 글자 한글 이름, 긴 영문 이름, 짧거나 긴 이메일처럼 값 길이가 달라도 선택한 범위만 교체하며 앞뒤 문구와 기존 텍스트 런의 글꼴·색상·크기를 보존한다.
- 같은 텍스트 상자 안의 겹치지 않는 여러 범위를 각각 연결하고, 기존 텍스트 상자 전체 치환 저장 양식도 호환한다. 문단을 가로지르는 선택은 줄마다 따로 연결한다.
- 전체 Node 테스트, 빌드 사전검사, 개발·패키지 스모크와 980×680 드래그 인식, 11개 가이드·215단계가 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.30-Windows.exe`
- 크기: `111,034,136` bytes
- SHA-256: `6DFBC5D6BE5F1836FAB515D90988CF29EE378B10A6C2C1344A49CEF753E0555A`
- GitHub Release `cmoe-workspace-v1.15.30`, Cresero 고정 업데이트 피드, Worker `81699c6d-833c-4f9c-bf5c-64005fc256dc` 배포를 완료했다.
- 실제 앱 업데이트 코드로 1.15.28·1.15.29는 1.15.30을 발견하고, 1.15.30·1.15.31은 재설치나 다운그레이드를 하지 않음을 확인했다. 공개 설치본의 크기·SHA-256·FileVersion도 로컬 빌드와 일치한다.
- 외부 PC에서 업데이트 버튼을 누른 뒤 설치·재실행·기존 자료 보존을 확인하는 과정과 신뢰할 수 있는 Windows 코드 서명은 아직 사용자 측/향후 검증 항목이다.

## 1.15.31 업데이트 진행창과 설치 보조 프로세스 복구

- 사용자 보고대로 이 PC에서도 1.15.30 설치 파일 다운로드와 로컬 안전 백업은 완료됐지만 실제 설치 앱은 1.15.29에 머문 상태를 확인했다.
- 원인은 앱 종료와 PowerShell 설치 보조 프로세스의 기존 PID 확인 사이 경쟁 조건으로 판단했다. 기존 앱이 이미 정상 종료된 경우에는 검증된 설치를 계속하고, 경로가 다른 살아 있는 PID는 계속 거부한다.
- 설치 실패 시 기존 앱을 `--update-failed`로 다시 열어 실패 사실을 표시하고, 저장·백업 실패 시 설치 예약을 폐기한다.
- 업데이트 버튼을 누르는 즉시 어느 화면에서나 전역 진행창을 열어 연결·다운로드·SHA-256 검증·작업 저장·로컬/Drive 백업·설치·자동 재실행을 단계별로 표시한다. 재실행 후에는 완료 버전을 표시한다.
- 전체 Node 테스트, 빌드 사전검사, 개발·패키지 스모크와 전역 진행창 최소 창 배치, 11개 가이드·215단계가 통과했다.
- 이 PC의 1.15.29 설치본 위에 1.15.31 설치기를 실제 무인 실행해 종료 코드 0, FileVersion 1.15.31, 사용자 데이터 파일 24개의 전후 지문 일치를 확인했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.31-Windows.exe`
- 크기: `111,036,422` bytes
- SHA-256: `BF944ADDCAD3BC8566E83E00383EABB3D78D156196C247361B200FBA992A0843`
- GitHub Release `cmoe-workspace-v1.15.31`, Cresero 고정 피드, Worker `010a1c49-3cbf-4473-a27c-d780038c89da` 배포를 완료했다. 운영 피드에서 1.15.29·1.15.30은 업데이트 가능, 1.15.31·1.15.32는 재설치·다운그레이드하지 않는 것으로 판정했다.
- 공개 설치본의 크기·SHA-256·FileVersion은 로컬 빌드와 일치했다. Windows UI 자동화 도구의 데스크톱 접근 거부로 설치 완료창 캡처만 별도 미검증이며, 신뢰할 수 있는 코드 서명도 아직 없다.

## 1.15.32 환경 설정의 수동 업데이트 확인

- 환경 설정의 첫 번째 전체 너비 영역에 `업데이트 확인`을 배치했다. 현재 버전·확인 결과·수동 확인·다운로드 후 업데이트·취소·검증 세부정보를 한곳에서 확인한다.
- 사용자는 현재 설치된 1.15.31에서 이 항목을 눌러 1.15.32 업데이트 흐름과 전역 진행창을 직접 시험할 수 있다.
- 전체 테스트·빌드 사전검사와 개발·패키지 11개 가이드·215단계 스모크가 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.32-Windows.exe`, 크기 `111,036,623` bytes, SHA-256 `CFDBC3499806F5738596576750BBB7F40726578EEC24298DFAE01250091CAE5F`, 서명 없음.
- GitHub Release `cmoe-workspace-v1.15.32`, Cresero 고정 피드와 Worker `9b430ce9-169a-4621-9d4c-66f7c29c48cd` 배포를 완료했다. 실제 앱 코드에서 1.15.31은 업데이트 가능하고 1.15.32·1.15.33은 재설치·다운그레이드하지 않는다. 공개 설치본의 크기·해시·FileVersion도 일치한다.

## 1.15.33 업데이트 후 바로가기·버전 인계 고정

- 업데이트 설치 시 기존 바탕화면·시작 메뉴 기본 바로가기를 새 설치 EXE 대상으로 다시 만들어 대상 경로와 아이콘 메타데이터를 갱신한다. 사용자가 바탕화면 바로가기를 직접 삭제했다면 설치기가 임의로 되살리지 않는다.
- 업데이트된 앱은 `--updated` 시작 시 두 기본 바로가기를 현재 `process.execPath`로 한 번 더 확정하고 `installed-version.json`에 버전과 실제 실행 경로를 기록한다.
- 설치 helper는 새 파일의 FileVersion이 기대 버전과 같은지 확인한 뒤 그 정확한 EXE를 `--updated`로 한 번 실행한다. 실패한 경우에만 기존 경로를 `--update-failed`로 연다.
- 새 설치부터 경로 선택을 막고 사용자별 고정 설치 위치를 사용한다. 기존 설치는 같은 AppId와 등록 경로를 따라 인플레이스 업데이트한다.
- 전체 Node 검사, 빌드 사전검사, 개발판 11개 가이드·215단계 스모크와 패키지판 스모크가 통과했다. 설치형은 `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.33-Windows.exe`, 크기 `111,029,881` bytes, SHA-256 `2DEC2EC47A6495B729C81691B19F455F7D75AACFE9E84EA6ED8A5D97E5611A92`, FileVersion 1.15.33, 서명 없음이다.
- 사용자 요청에 따라 이 PC의 현재 1.15.31 설치본은 변경하지 않았다. 실제 앱 내 1.15.31→1.15.33 업데이트와 Windows 아이콘 표시 확인은 사용자가 직접 시험한다.

## 1.15.34 종료 대기 경쟁 조건 수정

- 실제 1.15.31 앱에서 1.15.33 설치기를 내려받고 로컬 백업까지 만들었지만 설치·재실행되지 않는 현상이 두 번 발생했다. 바탕화면과 시작 메뉴 링크는 모두 정식 설치 경로였으므로 다른 아이콘 문제가 아니었다.
- 같은 캐시 설치기를 앱 종료 상태에서 `/S`로 직접 실행하면 exit 0으로 성공했고 설치 EXE·등록 버전·두 기본 바로가기가 모두 1.15.33을 가리켰다. 새 앱도 해당 경로에서 `--updated`로 실행했다.
- helper의 `Get-Process`와 `Wait-Process -ErrorAction Stop` 사이에 앱이 종료되는 경쟁 조건을 제거했다. 경로를 얻을 수 있을 때만 process identity를 확인하고, 이미 종료된 PID는 정상으로 취급한다. 설치기에는 `/S`만 전달하고 새 앱에만 `--updated`를 전달한다.
- 1.15.34 설치형은 `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.34-Windows.exe`, 크기 `111,029,704` bytes, SHA-256 `07182921E044D6596F84E0F2312C08A7F10A3A067446F957D488133A6D6C740C`, FileVersion 1.15.34, 서명 없음이다.

## 1.15.35 자동 업데이트 시험용 후속 버전

- 사용자 요청에 따라 현재 PC의 설치된 1.15.34는 유지하고, 수정된 helper가 다음 버전을 실제로 자동 설치·재실행하는지 직접 시험할 수 있도록 기능·데이터 구조 변경 없는 1.15.35를 배포한다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.35-Windows.exe`, 크기 `111,029,756` bytes, SHA-256 `7597DC6358C9A0B373B72D2AF8C02302FD4E14AEFE118AC52BDB309DB36D380E`, FileVersion 1.15.35, 서명 없음.
- 이 PC에는 1.15.35를 직접 설치하지 않는다. 사용자가 1.15.34의 환경 설정에서 업데이트를 시작해 다운로드·백업·종료·설치·바로가기·자동 재실행을 확인한다.

## 1.15.36 앱 종료 후 네이티브 업데이트 진행 창

- 1.15.34→1.15.35 앱 내 시험도 설치 파일 다운로드·검증과 안전 백업까지 진행됐지만 앱 종료 후 설치·재실행이 보이지 않았고 실제 버전은 1.15.34에 남았다.
- 캐시된 1.15.35 설치기를 앱 종료 상태에서 `/S`로 실행하면 약 42초 뒤 exit 0으로 설치됐다. 이 무표시 시간에 사용자가 앱을 다시 열면 기존 프로세스와 설치가 겹칠 수 있으므로 앱 화면 안의 진행창만으로는 충분하지 않다.
- 1.15.36 helper는 별도 Windows Forms 진행 창을 표시하고 닫기 버튼을 비활성화한다. 정확한 설치 경로의 모든 기존 앱 프로세스가 끝난 뒤 설치기를 실행하고, 설치 종료·FileVersion 검증까지 창을 유지한 다음 새 앱을 `--updated`로 연다.
- 캐시 폴더의 `update-helper.log`에 helper 시작, 앱 프로세스 종료, 설치 시작/종료, 검증 버전 또는 오류 메시지를 기록한다.
- 전체 Node 테스트·빌드 사전검사·PowerShell helper 구문 검사·전체 스모크를 통과했다. 첫 스모크에서 문서 편집 Undo 타이밍 검사가 한 번 실패했지만 같은 소스의 즉시 재실행에서 11개 가이드·215단계 전체가 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.36-Windows.exe`, 크기 `111,030,666` bytes, SHA-256 `5E09133AA14B6020768BF1B17522B491F06F06E4164D404ED07120C592293C42`, FileVersion 1.15.36, 서명 없음.
- 이 PC에 `/S`로 기준 설치해 exit 0, 핵심 사용자 데이터 지문 `C5473782A22BD9B07E8F52C9B5C530EB62162A0AB103F7BF596CD2ED6BED8234` 전후 일치, 바탕화면·시작 메뉴와 실제 EXE 1.15.36을 확인했다. 다음 무변경 시험 버전으로 앱 내부 전체 흐름을 검증한다.

## 1.15.37 자동 업데이트 시험용 후속 버전

- 1.15.36 네이티브 helper의 전체 동작을 실제 앱 내부에서 확인하기 위한 무변경 후속 버전이다.
- 현재 PC는 1.15.36에 유지하고 1.15.37만 GitHub Release와 Cresero 고정 피드에 게시한다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.37-Windows.exe`, 크기 `111,030,789` bytes, SHA-256 `F9344ABD6325B927F90D3A8E34EBAEAC1FAC92CF0CF507C7AA693F458AA18248`, FileVersion 1.15.37, 서명 없음.
- 사용자는 환경 설정에서 업데이트를 시작한 뒤 앱이 꺼져도 별도 `CMOE Workspace 업데이트` 창이 닫힐 때까지 앱이나 바탕화면 아이콘을 다시 누르지 않는다. 설치 완료 뒤 1.15.37이 자동으로 열리고 같은 업데이트가 재표시되지 않아야 통과다.
- GitHub Release와 Cresero Worker `4392b35b-d1c2-461c-86c6-8c85f2c0dad6`에 배포했다. 공개 파일 크기·SHA-256·FileVersion 일치와 앱 코드의 1.15.36→1.15.37 발견을 확인했다.

## 1.15.38 helper 선기동과 준비 확인

- 1.15.36→1.15.37 시험에서도 설치 파일과 안전 백업은 정상 생성됐지만 `update-helper.log`가 없고 실제 버전은 1.15.36에 남았다. helper가 실행된 뒤 실패한 것이 아니라 최종 종료 이벤트에서 시작되지 않은 것이다.
- 설치 helper를 `before-quit`의 마지막 순간에 직접 detached spawn하던 구조를 제거했다. 백업 직후 앱이 살아 있을 때 bootstrap PowerShell이 Windows `Start-Process`로 helper를 독립 실행하고, helper가 네이티브 창을 표시한 뒤 `helper ready`를 로그에 쓴 것을 확인해야만 앱을 종료한다.
- 실제 Windows 시험에서 부모 Node 프로세스 종료 뒤에도 helper가 살아남아 앱 종료를 감지하고 다음 단계까지 기록했다. 전체 Node 시험과 11개 가이드·215단계 스모크도 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.38-Windows.exe`, 크기 `111,031,606` bytes, SHA-256 `F4CF7AB88D07944C0926EE4B56855EB25C465F10DE52244B5AF1549C02D94CEC`, FileVersion 1.15.38, 서명 없음.
- 이 PC에 1.15.38을 `/S`로 설치해 exit 0과 핵심 사용자 데이터 지문 `5AE8B3C90DB7B8AF09EB42A705B21C62D75BCFA33D40E5AB18DD7E53B0258F0D` 전후 일치를 확인했다. 다음 1.15.39 무변경판으로 실제 앱 업데이트를 재검증한다.

## 1.15.39 자동 업데이트 실제 검증판

- 1.15.38의 helper 선기동과 Windows `Start-Process` 독립 실행을 실제 앱 내부 흐름으로 검증하는 무변경 후속판이다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.39-Windows.exe`, 크기 `111,031,475` bytes, SHA-256 `895D720F2DBE0A99B12E431BB26624DDFD668AB7C7822F75E5720D97F8DE8942`, FileVersion 1.15.39, 서명 없음.

## 1.15.40/1.15.41 독립 helper 해시 검사 호환

- 실제 1.15.38→1.15.39 시험에서 helper 준비·앱 종료 감지·실패 재실행은 정상 동작했다. 로그는 독립 Windows PowerShell이 `Get-FileHash`를 찾지 못해 설치 직전에 중단됐음을 증명했다.
- 외부 cmdlet을 제거하고 .NET `SHA256.Create()`와 `FileStream`으로 해시를 계산한다. 합성 실행 파일에서 해시 검사를 통과하고 `installer starting`까지 도달하는 실제 helper 시험을 통과했다.
- 이 PC에는 1.15.40을 기준 설치했다. 1.15.41 설치형은 크기 `111,031,096` bytes, SHA-256 `F24DAB46FE4DBE915B1955B71D14B8E123F92E6174B6C526A5F748809C85CDFF`, FileVersion 1.15.41이며 실제 앱 자동 업데이트 최종 검증용이다.
- 실제 종단 시험에서 helper 로그가 `helper ready`, `app processes stopped`, `installer starting`, `installer exited 0`, `verified 1.15.41` 순서로 완료됐다. 새 설치 EXE가 `--updated`로 자동 재실행됐으며 실행 버전은 1.15.41이다.
- 핵심 사용자 데이터 지문은 전후 `5AE8B3C90DB7B8AF09EB42A705B21C62D75BCFA33D40E5AB18DD7E53B0258F0D`로 일치했다. 이번 자동 설치·검증·재실행 경로는 실제 통과다.

## 1.15.42 사용자 재시험 후속판

- 사용자가 1.15.41에서 수정된 자동 업데이트를 직접 다시 확인할 수 있도록 기능·데이터 구조 변경 없는 1.15.42를 배포한다.
- 현재 PC의 1.15.41은 유지한다. 1.15.42를 직접 설치하지 않고 앱 내부 업데이트로만 시험한다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.42-Windows.exe`, 크기 `111,031,146` bytes, SHA-256 `C04EF78BC62EABA520EF2D70E7253DB95B16C457D62F031E37420A1BD9D5782C`, FileVersion 1.15.42, 서명 없음.
- GitHub Release와 Cresero Worker `0ff7e14d-56ed-4058-af81-ab74be36327e`에 배포했다. 실제 앱 코드가 설치된 1.15.41에 1.15.42를 제안하며, 현재 PC는 사용자 시험을 위해 1.15.41로 유지했다.

## 1.15.43 앱 종료 뒤 보이는 업데이트 진행 창

- 자동 업데이트 자체는 1.15.42까지 정상 완료됐지만 앱 종료부터 재실행 사이에 진행 UI가 보이지 않아 사용자가 튕김과 정상 설치를 구분할 수 없었다.
- 숨김 PowerShell의 첫 창 표시 제한을 Windows `ShowWindow`로 해제하고 작업 표시줄 표시를 활성화했다. 준비·파일 검증·설치·버전 확인·재실행 문구와 marquee 진행 표시를 유지한다.
- 중첩 EncodedCommand의 Windows 길이 제한을 피하기 위해 helper를 BOM 포함 임시 스크립트 파일로 만들고 짧은 bootstrap에서 실행한다.
- 실제 helper 프로세스의 윈도우 핸들, `CMOE Workspace 업데이트` 제목, 화면 내 좌표, visible 상태와 `helper ready` 로그를 확인했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.43-Windows.exe`, 크기 `111,031,533` bytes, SHA-256 `574FC2F8EA18A0B9C3DA077A93A0DA534888CCF9B3EB436B325AF217CB9AA999`, FileVersion 1.15.43, 서명 없음.
- 이 PC에 1.15.43을 기준 설치해 exit 0과 핵심 사용자 데이터 지문 `5AE8B3C90DB7B8AF09EB42A705B21C62D75BCFA33D40E5AB18DD7E53B0258F0D` 전후 일치를 확인했다. 다음 1.15.44 무변경판으로 진행 창을 사용자가 시험한다.

## 1.15.44 보이는 진행 창 시험판

- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.44-Windows.exe`, 크기 `111,031,645` bytes, SHA-256 `24645D6015511755741D34920A2F75E3DC85B98118A5AAA0E74CCCEA0BB45BC2`, FileVersion 1.15.44, 서명 없음.
- 현재 PC는 1.15.43으로 유지하고 1.15.44를 앱 내부 업데이트로 시험한다.
- GitHub Release와 Cresero Worker `b4f6ce3e-bc17-42a1-a36e-dfc6980c6c19`에 배포했다. 실제 앱 코드가 설치된 1.15.43에 1.15.44를 제안한다.

## 1.15.45 앱과 같은 네이티브 업데이트 UI

- 1.15.44 사용자 시험에서 자동 업데이트 자체는 완료됐지만, 앱 종료 뒤 기본 Windows 진행 막대가 움직이지 않아 멈춘 것처럼 보이는 문제가 확인됐다.
- helper 창을 앱 내부 전역 업데이트 대화상자와 같은 `PROGRAM UPDATE` 헤더, 4단계 표시, 상태·상세 설명 구조로 바꿨다.
- 설치기가 내부 퍼센트를 제공하지 않으므로 가짜 퍼센트를 표시하지 않는다. 설치 파일 해시 검증은 실제 읽은 바이트 기준 25~45%로 표시하고, NSIS 설치 중에는 직접 그린 막대가 계속 왕복하면서 `설치 중 · N초`가 갱신된다. 설치 후 EXE/FileVersion 확인과 완료는 95%, 100%로 표시한다.
- 기본 `ProgressBar` 및 운영체제 marquee 애니메이션 의존성을 제거했다. 전체 Node 시험·빌드 사전검사, helper PowerShell 구문 분석, 실제 네이티브 창 생성과 응답 상태를 확인했다.
- 1.15.45 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.45-Windows.exe`, 크기 `111,032,314` bytes, SHA-256 `1CEDCF60425DA9A7F0EDA0113775720C90E46621204DCB467A6BC0F1D9D8E6C8`, FileVersion 1.15.45, 서명 없음.
- GitHub Release와 Cresero Worker `2ac09373-605a-477b-bc96-33ce93462756`에 배포했다. 공개 설치 파일의 크기·해시가 피드와 일치하고 실제 업데이트 코드가 설치된 1.15.44에 1.15.45를 제안한다.
- 현재 설치된 1.15.44에서 사용자 화면의 전 구간 지속 표시를 최종 확인한다.

## 1.15.46 업데이트 완료 안내 일회성 처리

- 1.15.45 업데이트 후 트레이 프로세스가 `--updated` 인자를 유지한 상태에서 추가 프로그램을 열면, 각 renderer가 같은 완료 상태를 다시 받아 완료창을 반복 표시했다. 기본 바로가기 두 개의 Arguments는 모두 빈 값이므로 바로가기 오염은 아니었다.
- 메인 프로세스가 성공·실패 시작 알림을 최초 `workspace:app-info` 요청에서만 소비하도록 별도 상태 객체로 분리했다. 이후 추가 프로그램, 새 창, 트레이에서 다시 연 화면에는 완료 상태를 전달하지 않는다.
- 성공·실패·일반 실행과 두 번째 요청을 검사하는 회귀 시험, 전체 Node 시험, 빌드 사전검사를 통과했다.
- 1.15.46 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.46-Windows.exe`, 크기 `111,032,222` bytes, SHA-256 `9E0A03E618350499A41822E4DFBA769B35F30118C0493E0D9ABEFD4D863CB486`, FileVersion 1.15.46, 서명 없음.
- 현재 설치된 1.15.45의 자동 업데이트 후속판으로 배포해 한 번만 표시되는지 확인한다.

## 1.15.46 표준 electron-updater 전환

- 반복된 자체 PowerShell helper 문제를 구조적으로 끝내기 위해 자체 다운로드, bootstrap, Windows Forms helper와 수동 재실행 소유권을 제거했다. 1.15.46은 `electron-updater 6.8.12`의 `NsisUpdater`와 one-click NSIS를 사용한다.
- 1.15.45까지는 기존 Cresero `update.json`이 전환용 1.15.46을 제공해야 한다. 1.15.46 이후에는 `/downloads/cmoe-workspace/updater/latest.yml`, 버전 설치 파일, `.blockmap` 세 표준 파일을 사용한다.
- 전체 CMOE `BrowserWindow`를 저장·비활성화한 뒤 문서 처리, Gmail 작업 큐, Drive 동기화, 로컬/선택형 Drive 백업이 끝나야 `quitAndInstall(false, true)`로 넘긴다. 종료 준비 중 새 프로그램 창·명단 창·두 번째 인스턴스 실행은 차단한다. 외부 로그인 브라우저는 종료 대상이 아니다.
- 앱이 열린 동안은 다운로드 실제 바이트를 표시하고, 앱 종료 뒤에는 실제 one-click NSIS 진행 창이 표시된다. 보조 설치기의 다음/완료 버튼 대기는 없고 설치가 끝나면 1회 자동 재실행한다.
- 패키지에서는 `electron-log` 콘솔 전송을 꺼 GUI 앱의 닫힌 stdout `EPIPE`를 방지한다. 로그 파일은 `%APPDATA%/cmoe-workspace/logs/main.log`에 남는다. Generic provider는 `useMultipleRangeRequest: false`, `disableWebInstaller: true`다.
- 설치본 런타임은 `resources/updater-runtime/node_modules`의 명시적 허용 목록으로 포함한다. preflight가 목록과 설치 여부를 확인한다. 런타임 `npm audit --omit=dev`는 취약점 0건이다.
- 분리 시험 앱에서 1.15.46→1.15.47 실제 종단 시험을 통과했다. 열린 창은 Workspace/Gmail Flow/문서 편집 세 개였고, 다운로드·종료·NSIS 진행·자동 재실행 뒤 설치 EXE는 1.15.47, 저장 표식 보존은 true였다. `before-1.15.47-*` 로컬 스냅샷도 생성됐다.
- 전체 Node 시험, 빌드 사전검사, 11개 가이드·215단계 Electron UI 스모크가 통과했다.
- 최종 운영 전환 산출물: `CMOE-Workspace-Setup-1.15.46-Windows.exe`, 111,711,150 bytes, SHA-256 `AB325D23350B0C95F203DCBE334D2F9986A71DC6259112726029B4E3088DFE7D`, FileVersion 1.15.46, NotSigned. blockmap 118,377 bytes, `latest.yml` size·SHA-512 일치.
- GitHub 소스·배포 자산 Release `cmoe-workspace-v1.15.46`과 Cresero Worker `10f58166-f12b-43dd-9300-a558b2c7800e`를 공개했다. 기존 `update.json`과 새 `/updater/latest.yml`을 한 배포 단위로 1.15.46에 맞췄고, 공개 설치 파일 재다운로드 결과 111,711,150 bytes와 SHA-256이 원본과 일치했다. blockmap은 118,377 bytes다.

## 1.15.47 최종 발송 본문 확인 일괄 체크

- Gmail Flow의 즉시 발송·예약 발송 최종 확인창에 대상별 확인은 유지하고, 전체 대상의 받는 사람·제목·본문을 한 번에 확인하는 체크 항목을 복원했다.
- 전체 체크를 켜면 모든 대상이 확인 상태가 되어 최종 발송 버튼이 활성화된다. 이후 한 명을 해제하면 전체 체크는 중간 상태가 되며, 모든 대상을 다시 확인하기 전에는 발송할 수 없다.
- Chrome 확장, 독립 Gmail Flow, CMOE Workspace 내 Gmail Flow가 공유하는 화면·코어에 적용했다. 버전은 확장 0.6.1, 독립 Gmail Flow 0.7.1, Workspace 1.15.47이다.
- 전체/일부/해제 상태 단위시험, Gmail Flow 전체 시험, Workspace 전체 시험, 빌드 사전검사를 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.47-Windows.exe`, 111,711,351 bytes, SHA-256 `AFDA7C88ADA1AE63E59F43A11A311F291938196A2D2E46175A170099E308402E`, FileVersion 1.15.47, NotSigned. blockmap은 118,374 bytes이며 `latest.yml`의 크기·SHA-512와 일치한다.
- GitHub 소스·배포 자산 Release `cmoe-workspace-v1.15.47`과 Cresero Worker `2c536791-07d3-43eb-90a2-de6a75b7ba84`를 공개했다. `update.json`과 `updater/latest.yml`은 1.15.47을 제공한다. 공개 설치 파일을 다시 내려받아 111,711,351 bytes와 SHA-256이 로컬 원본과 일치함을 확인했고 공개 blockmap은 118,374 bytes다.

## 1.15.48 대량 발송 안전 속도와 실패 대상 이어 보내기

- Gmail API `Total Query Cost` 분당 사용자 한도와 회사 수신 서버의 burst 제한을 함께 고려해 실제 전송을 발신 계정당 5초에 한 통으로 제한했다. 이론상 `messages.send`만 계산한 분당 60통을 목표로 사용하지 않는다.
- 즉시 발송과 로컬 큐는 한 번에 한 대상만 보내고 영속 알람으로 다음 대상을 이어간다. Gmail 403 rate limit·429·5xx의 reason과 `Retry-After`를 읽어 최대 8회 지수 백오프하며 영구 오류는 자동 반복하지 않는다.
- 온라인 Apps Script는 작업당 한 트리거에서 최대 12명을 5초 간격으로 처리한다. 남은 대상은 다음 1분 트리거에서 이어지며 이전 안전 정책 스크립트는 갱신 전 새 예약을 막는다.
- 발송 기록의 `실패 대상 다시 보내기`는 실패 항목만 추출하고 성공 항목을 제외한다. 사용자가 받는 사람·제목·본문을 다시 확인한 뒤 새 안전 발송 작업으로 등록한다.
- 기존 프로젝트·명단·템플릿·계정 자료와 원본 작업 기록은 보존한다.
- 전체 Node 시험, Retry-After·영구 오류·혼합 결과·로컬 영속 큐·온라인 12명 분할 시험, 빌드 사전검사, 11개 가이드·215단계 UI 스모크를 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.48-Windows.exe`, 111,720,067 bytes, SHA-256 `1EF2BDBC8AE154D54E9402E8C910B941DAA81505EEED3820C5978CC454C24BD4`, FileVersion 1.15.48, NotSigned. blockmap은 118,413 bytes이며 `latest.yml`과 일치한다.
- GitHub 소스·배포 자산 Release `cmoe-workspace-v1.15.48`과 Cresero Worker `f0136cc6-110e-4ac2-aa26-8cbda98320f3`를 공개했다. 공개 피드 2종, 설치 파일, blockmap, 변경 안내와 온라인 설정 ZIP을 확인했고 재다운로드 설치 파일의 크기·SHA-256이 로컬 원본과 일치했다.

## 1.15.49 작업별 발송 간격과 Gmail 보낸편지함 확인

- 즉시 발송·예약 발송·실패 대상 재전송의 최종 확인창에서 2~60초 간격을 작업마다 선택한다. 기본 5초, 5초 미만 경고, 동일 회사 집중 발송 8~10초 안내를 유지한다. 1초 간격은 발송과 보낸편지함 확인 API 합산 할당량 때문에 제외한다.
- 로컬 Gmail 큐는 선택 간격을 작업에 영속 저장하고 발신 계정 전체 대기 시각에 적용한다. 온라인 Apps Script는 정책 버전 3에서 같은 간격을 사용하며, 긴 간격에는 실행당 처리 수를 줄여 누적 sleep이 4분을 넘지 않게 한다.
- Gmail API 발송 응답만으로 성공 처리하지 않는다. 반환된 메시지 ID를 다시 조회해 `SENT` 시스템 라벨이 확인된 경우에만 `발송 확인`으로 완료한다. 조회 지연은 조회만 최대 10회 재시도하며 절대 다시 발송하지 않는다. 끝내 확인하지 못하면 `전송 확인 실패`로 분리하고 실패 대상 재전송에서 제외한다.
- 전체 Gmail Flow 및 Workspace Node 시험, 11개 가이드·215단계 Electron UI 스모크, 빌드 사전검사를 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.49-Windows.exe`, 111,723,129 bytes, SHA-256 `D55EE1DA4C7D00C4859EC8CEDFF0D16ACC5D35AE383E9C0545A8C9BE24B6FD1D`, FileVersion/ProductVersion 1.15.49, NotSigned. blockmap 118,402 bytes이며 `latest.yml`과 일치한다.
- 패키지의 Gmail Flow와 `online-scheduler-setup`에 전송 간격 UI, 정책 버전 3, 보낸편지함 확인 코드가 포함된 것을 확인했다.
- 후속 분류 보강: 명확한 Gmail 거절만 `미발송 확인`으로 두고, 네트워크·Gmail 5xx 등 요청 결과가 불명확했던 대상은 `결과 불명`으로 분리한다. 재전송 버튼은 `failed`인 미발송 확인 대상만 추출하고 `unconfirmed` 결과 불명 대상은 제외한다.
- GitHub 소스·배포 자산 Release `cmoe-workspace-v1.15.49`과 Cresero Worker `6e857d2c-8937-41fb-a857-835272fd2339`를 공개했다. `update.json`, `updater/latest.yml`, 다운로드 페이지가 모두 1.15.49를 제공하며 공개 설치 파일 전체 재다운로드의 크기·SHA-256이 로컬 원본과 일치했다. 공개 blockmap은 118,402 bytes, 변경 안내는 1,550 bytes, 온라인 설정 ZIP은 8,659 bytes다.

## 1.15.50 전체명단·참여명단 비교와 일괄 발송 명단

- 문서 편집기의 Excel 명단 비교 도구를 전체명단과 실시간 참여명단을 정리하는 범용 도구로 확장했다. 서로 다른 파일뿐 아니라 같은 통합문서의 서로 다른 시트를 A/B로 사용할 수 있다.
- 최대 12개의 비교 열 쌍을 AND 조건으로 대조한다. 전화번호 표기 차이와 이메일·문자열의 대소문자·불필요한 공백을 정규화하며, 값이 비어 있는 비교 키는 임의로 일치시키지 않는다.
- 결과 정렬 기준을 A/B 중 선택하고, 양쪽에서 출력할 열과 순서를 정한다. 첫 시트 `일괄 발송 명단`은 일치한 행과 선택한 열만 포함하고, 중복·미일치 검토 시트 및 선택형 그룹 시트는 유지한다.
- 앱이 열린 동안 로컬 또는 동기화된 Excel의 변경을 수동으로 다시 읽거나 30초마다 확인할 수 있다. 이는 Google Sheets API 직접 실시간 구독이 아니며 결과 파일은 검토 후 사용자가 저장한다.
- 동일 통합문서 두 시트, 복합 키, 전화번호 정규화, B 기준 정렬, 선택 열 출력, 검토 시트를 회귀 시험으로 확인했다. 전체 Node 시험, preflight, 11개 가이드·215단계 Electron UI 스모크, ASAR 포함 검사를 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.50-Windows.exe`, 111,725,767 bytes, SHA-256 `DD1D9E911E7D9DA7F31A2C615E7A6A5B9FF4E45CF72514C265973C78C43DCD61`, FileVersion/ProductVersion 1.15.50, NotSigned. blockmap 118,412 bytes, `latest.yml` size·SHA-512 일치.
- GitHub 소스·배포 자산 Release `cmoe-workspace-v1.15.50`과 Cresero Worker `547c2246-4d25-4b9d-963d-e455a41b8d29`를 공개했다. `update.json`, `updater/latest.yml`, 다운로드 페이지가 모두 1.15.50을 제공하며, 공개 설치 파일 전체 재다운로드의 크기·SHA-256이 로컬 원본과 일치했다. 공개 blockmap은 118,412 bytes, 변경 안내는 1,465 bytes, 온라인 설정 ZIP은 8,659 bytes다.

## 1.15.51 참여 조건 필터와 A/B 공통 열 통합

- 이름+전화번호+메일처럼 여러 열로 A/B 행을 먼저 연결하고, 연결된 결과에 `B 참여상태 = 미참여` 같은 조건을 별도로 적용한다. 같음·포함·같지 않음·미포함·빈 값·값 있음과 최대 50개 AND 조건을 지원한다.
- 비교에 사용한 A/B 공통 열을 결과에서 하나로 합친다. `공통 열 통합 → A 나머지 → B 나머지`와 반대 순서 프리셋을 제공하고, 이후에도 열 제외와 위·아래 순서 조정이 가능하다.
- 조건 전 연결 인원과 조건 통과 결과 대상을 구분한다. 결과 대상이 0명이어도 헤더를 가진 빈 `일괄 발송 명단`을 만들어 조건 설정을 확인할 수 있다.
- 동일 통합문서 두 시트에서 이름+전화번호+메일 복합 연결, B 응답 필터, 통합 이메일, A/B 선택 열 순서를 실제 결과 XLSX로 검증했다. 전체 Node 시험, preflight, 11개 가이드·215단계 Electron UI 스모크, ASAR 포함 검사를 통과했다.
- 설치형: `workspace/desktop-dist/CMOE-Workspace-Setup-1.15.51-Windows.exe`, 111,731,569 bytes, SHA-256 `9B907BC49A45858225C5F4C28A0D5F18D2F7DE38D1652E088ED2ABF44C3B3926`, FileVersion/ProductVersion 1.15.51, NotSigned. blockmap 118,309 bytes, `latest.yml` size·SHA-512 일치.
- GitHub 소스·배포 자산 Release `cmoe-workspace-v1.15.51`과 Cresero Worker `033fd83a-1117-4613-9da2-d975de2e68b9`를 공개했다. `update.json`, `updater/latest.yml`, 다운로드 페이지가 모두 1.15.51을 제공하며 공개 설치 파일 전체 재다운로드의 크기·SHA-256이 로컬 원본과 일치했다. 공개 blockmap은 118,309 bytes, 변경 안내는 1,421 bytes, 온라인 설정 ZIP은 8,659 bytes다.

## 1.15.52 메일 편집 리본 및 설치 글꼴 자동 조회

- 이전 1.15.51 이후 작성/초안 수정용 서식 리본, 실제 Excel 표·사진 붙여넣기, 표 셀 편집 및 Windows 설치 글꼴 자동 목록을 배포했다. 글꼴 이름만 로컬에서 조회한다. Google Apps Script 운영 배포는 변경하지 않았으므로 새 서식 예약 발송은 갱신된 설정 묶음으로 사용자가 배포해야 한다.
- E2E: 운영과 분리된 `kr.co.cmoe.workspace.update-test`에서 1.15.47 → 1.15.52 차등 업데이트. 메인/Gmail Flow/문서 편집 창 3개에서 정상 종료, 새 파일의 버전, 자동 재실행, 합성 데이터 marker, 백업, 두 바로가기 대상을 확인했다. 운영 앱 설치는 변경하지 않았다.
- 소스 `b597324`; 배포 Release `CLim020924/cresero-downloads:cmoe-workspace-v1.15.52`; 사이트 소스 `0f75382`, `cresero-main` Worker `71be6e13-764a-46da-b80a-3a3cefbc211b`. 최신 Notebook/LinkSave 다운로드를 유지했다.
- 설치 파일 111,770,180 bytes, SHA-256 `42B711B649F07454205963A0A8D3F3A327B7C0FFF26957E6F2FCF1A4347B1C96`, FileVersion/ProductVersion 1.15.52, Authenticode `NotSigned`. blockmap 118,636 bytes. 공개 Cresero 다운로드 전체를 다시 받아 SHA-256과 표준 피드 SHA-512가 모두 일치하고 Range 206이며 구버전 1.15.51 blockmap도 그대로 열리는 것을 확인했다.

## 1.15.53 글자 크기와 표·사진 작업

- 글자 크기 직접 입력, 숫자로 표 삽입, 표·사진 이동·크기 조절, 행·열 추가/삭제 및 각 크기 설정을 배포했다. 메일 본문 순서 안에서 이동하며 개체 가로 정렬은 포함하지 않았다.
- 운영과 분리된 설치형 1.15.52 → 1.15.53에서 업데이트, 자동 재실행과 합성 데이터 표식 보존 확인. 공개 다운로드와 피드의 SHA-256/SHA-512 및 Range 206이 일치하고, 구/신 blockmap 응답 확인. 설치 파일 111,779,823 bytes, SHA-256 `EF8BDC306C437095FB8239D80DB0C77E2B9CFE8DD22E562C7E1B6592FFDC3054`, Authenticode `NotSigned`.
- 앱 소스 `1fc7fd9`, 배포 `CLim020924/cresero-downloads:cmoe-workspace-v1.15.53`, 사이트 소스 `1c5fe13`, `cresero-main` Worker `41760911-27ca-4685-be46-7a4a2b29a3f6`. 새 기능을 포함한 실메일 재전송은 하지 않았다.

## 1.15.54 PDF 글꼴 자동 대체와 미리보기

- 자격을 갖춘 PDF 변환 경로에서 자동 대체를 선택하면 원본을 건드리지 않고 임시 PDF를 생성한다. 미리보기를 연 뒤 같은 PDF를 저장한다. 원본 글꼴 유지와 지원 형식의 수동 대체를 유지한다. Word 합성 문서로 Arial Unicode MS 및 두 번째 누락 글꼴, 원본 및 미리보기/저장 바이트 일치를 검증했다.
- 운영과 분리된 1.15.53 → 1.15.54 시험판에서 증분 다운로드, 앱 소유 창 3개 종료, NSIS 진행 창, 자동 재실행과 합성 저장 표식·백업·바탕화면/시작 메뉴 바로가기 보존을 확인했다. 실제 운영 사용자 환경은 변경하지 않았다.
- `CLim020924/cresero-downloads:cmoe-workspace-v1.15.54`, `cresero-main` Worker `75582c21-a3e3-44ea-9c54-6da9557da7fa` 100%. 공개 설치 파일 전체 재다운로드 111,782,395 bytes, SHA-256 `CDD222F696A75F5E9C452958BC0720C91BDBBD03B6406ABA88147286970A6EB4`, FileVersion 1.15.54, Authenticode `NotSigned`. 표준 피드 SHA-512·Range 206·구/신 blockmap을 검증했다. 배포 의존성 감사에서 기존 electron-updater 경유 moderate semver 경고를 확인했으며 업데이터를 교체하지 않았다.

## 1.15.55 대상별 첨부와 PDF 페이지 검사

- 명단의 열로 대상별 파일을 매칭하고 선택한 PDF 페이지의 이름까지 확인하는 기능을 배포했다. 단위 시험, Electron PDF 페이지·IPC 검증 및 패키징된 앱의 11개 가이드/215단계 스모크를 통과했다. 실제 Gmail 발송이나 운영 Apps Script 배포는 하지 않았다.
- 분리된 1.15.54 → 1.15.55에서 세 창 종료, 증분 다운로드, NSIS 진행 창, 자동 재실행, 저장 표식과 로컬 백업, 바탕화면·시작 메뉴 바로가기와 재실행 후 중복 업데이트 없음 확인.
- 배포 Release `CLim020924/cresero-downloads:cmoe-workspace-v1.15.55`, `cresero-main` Worker `364ae072-d8b2-4d23-a435-29bef6bcf839` 100%. 파일 145,625,154 bytes, SHA-256 `F61E0FB4F8C0265D504AE571EEAA6386D7BB5BC6A9935D5FF11E390D245C7610`, FileVersion/ProductVersion 1.15.55, Authenticode `NotSigned`. 공개 전체 재다운로드와 표준 피드 SHA-512, Range 206, 구/신 blockmap, Apps Script ZIP을 검증했다.

## 1.15.56 복수 뒷말과 대상별 첨부 300명 검증

- 소스 `e2b64ab`. 뒷말을 여러 줄로 입력하고 작업당 1,000개·40MB까지 첨부한다. 300명·PDF 594개, 동명이인 18명, 실제 CMOE 가져오기에서 파일명·PDF 2쪽 각각 일치. 즉시 Gmail MIME과 예약 Apps Script 100명씩 3건은 모의 전송으로 각 594개 바이트를 대조했다. 운영 Google Apps Script의 프로젝트가 현재 로그인 계정에 없어 원격 배포는 변경하지 않았다.
- 분리된 1.15.55→1.15.56 증분 업데이트, 세 창 종료, NSIS 진행 창, 자동 재실행, 백업·데이터 표식과 바로가기, 패키징 스모크 11개 가이드/215단계 통과.
- `CLim020924/cresero-downloads:cmoe-workspace-v1.15.56`, `cresero-main` Worker `4d0c9371-af43-4518-b220-31868188adf8` 100%. 설치 파일 145,625,750 bytes, SHA-256 `D50A82DB31CA9B11678D0BC410117F9A02EAA12372FA522D30B0286F4BA2AA8F`, FileVersion 1.15.56, Authenticode `NotSigned`. 공개 전체 재다운로드, SHA-512, Range 206, 이전/새 blockmap 및 최신 스크립트 ZIP 검증.

## 1.15.57 파일 묶음별 대상 첨부

- 소스 `4017704`. 여러 폴더 선택을 누적하고 묶음별 파일명 규칙을 유지한다. 세 폴더, 같은 묶음 반복 선택, 다른 폴더 내 중복 제외, 개별 제거와 PDF 검사 켬·끔 각각 300명·594개 매칭을 실제 Electron 앱에서 확인했다. Gmail 초안·발송·Apps Script 변경 없음.
- 1.15.56→1.15.57 분리 설치 시험에서 3개 앱 창 종료, 실제 NSIS 설치 창, 자동 재실행, 저장 표식·로컬 백업·두 바로가기 확인. 패키징 스모크 11개 가이드/215단계 통과.
- `CLim020924/cresero-downloads:cmoe-workspace-v1.15.57`, `cresero-main` Worker `1c3ee5b8-dafa-41de-9e98-6bee0d8d40b7` 100%. 설치 파일 145,627,289 bytes, SHA-256 `33A3EBAEB55D6E886A69BE81999A58E788F507B88FBE5305EF402872215D84EA`, FileVersion 1.15.57, Authenticode `NotSigned`. 공개 전체 파일 재다운로드, 피드 SHA-512, Range 206과 구/신 blockmap 확인.

## 1.15.58 받는 사람 목록과 전체 PDF 검토

- 임시저장·예약·즉시발송 전 검토에 왼쪽 이름 목록과 초록색 확인 표시를 추가했다. 목록과 본문 아래 체크가 동기화된다. PDF를 열면 오른쪽 전체로 보고, 닫으면 목록으로 돌아온다. 파일 묶음별 이름 검사와 미리보기 범위를 독립 지정하며 원본 첨부를 자르지 않는다.
- Electron 합성 명단 300명/PDF 594개에서 검사 켬·끔 매칭, 세 검토 모드와 체크 동기화 확인. 일반 샘플 첫 미리보기 P95 173ms, 재열기 P95 8ms; 고밀도 이미지 90쪽 PDF의 선택 페이지는 0.87~1.57초. 패키징 스모크 11개 가이드/215단계 통과. 운영 Gmail 초안·메일 발송 또는 Apps Script 변경 없음.
- 분리 시험판 1.15.57 → 1.15.58에서 메인·Gmail Flow·문서 편집 창으로 시작해 증분 설치, 자동 재실행, 저장 표식·백업·바로가기 확인. 운영 설치 및 계정을 변경하지 않았다.
- `CLim020924/cresero-downloads:cmoe-workspace-v1.15.58`, `cresero-main` Worker `364bdf78-a5d7-46d2-b974-3b750fdb8ff8` 100%. 공개 145,630,442 bytes, SHA-256 `98D259070ADA4443EFC8C522B6B7D7CC9385B67D0051E9163AAC5293B178D617`. 공개 전체 다운로드·표준 SHA-512·Range 206·구/신 blockmap이 로컬 빌드와 일치.

## 1.15.59 메일 검토 창 전체 화면

- 소스 `5b29129`. 초안·예약·즉시발송 공통 검토 화면이 앱 내부 전체를 채운다. 데스크톱에서 PDF를 열고 닫아도 목록과 본문 위치가 유지되고, 좁은 창에서도 하단 버튼을 고정한다. Node 전체 테스트, 세 모드·좁은 창 Electron 검사, 패키징 스모크 11개 가이드/215단계 통과.
- 분리된 설치형 1.15.58 → 1.15.59에서 메인·Gmail Flow·문서 편집 3개 창, 증분 다운로드, 네이티브 설치창, 자동 재실행, 데이터 표식·합성 프로젝트·명단·메일 양식의 원본 및 백업, 바탕화면·시작 메뉴 바로가기 확인. 운영 앱과 Google 계정은 변경하지 않았다.
- `CLim020924/cresero-downloads:cmoe-workspace-v1.15.59`, `cresero-main` Worker `3e7a62d5-eded-4919-a32e-bc76361fc54c` 100%. 145,630,645 bytes, SHA-256 `637FA7A5D3CEBE1769E2AA14397A9DD65E32CF5B857E9C9AD265B30BAEC7D96D`, FileVersion/ProductVersion 1.15.59, Authenticode `NotSigned`. 다운로드 페이지, 전체 공개 재다운로드, SHA-512, Range 206 및 구/신 blockmap 확인.

## 1.15.60 바로가기 유지 관리 및 작업별 도움말 (로컬)

- 이 PC의 정식 1.15.59 설치 파일과 데이터는 건드리지 않고 바탕화면·시작 메뉴 링크만 복구했다. Windows 앱 목록에서 `CMOE Workspace` 등록을 확인했다.
- 설치기는 누락된 링크를 실제 설치 시 생성하고, 기존 설치 감지 시 설치 버전·실행 파일·링크 존재 상태와 선택 복구를 제공한다. 동일/다운그레이드 설치 차단과 표준 업데이터 진입은 유지한다.
- 분리 NSIS 시험: 1.15.58 설치 → 두 링크 없는 상태로 1.15.60 설치 → 두 링크 생성 확인. 동일 버전 무인 재설치 차단. 네이티브 유지 관리 화면에서 누락된 바탕화면만 선택해 복구했고 설치 EXE 해시와 선택하지 않은 시작 메뉴 링크를 그대로 유지했다.
- Workspace 가이드에서 단계별 검색과 설명 읽기, Gmail Flow에서 공통 첨부/대상별 첨부/PDF 이름 검사/미리보기 도움말을 추가했다. 기존 11개·215단계 스모크와 첨부 도움말 테스트 통과.
- 로컬 설치 파일 145,629,717 bytes, SHA-256 `C7B7A2E9BD2643077BC0D7ED7173D394673F34A65006556C74DEC4FF5AEC3FFA`. Cresero와 운영 앱 업데이트 피드는 변경하지 않았다.

## 1.15.60 공개 배포 (앱 내 복구 포함)

- 최종 소스 `397d09f`. 기존 사용자는 설치 파일 없이 설정에서 바탕화면·시작 메뉴 바로가기를 복구할 수 있다. 정식/시험 설치기가 생성하는 바로가기 이름과 App ID를 앱의 복구 코드에서도 격리했다.
- 분리 1.15.59 → 1.15.60 업데이트에서 두 바로가기가 모두 없는 상태, 세 앱 창, 네이티브 설치 화면, 자동 재실행, 앱 복구 버튼·작업별 가이드·반복 업데이트 없음, 합성 프로젝트/명단/메일 양식과 백업을 확인했다. 정식 설치 및 바로가기 해시는 바뀌지 않았다. Node/Electron과 패키징 스모크 11개 가이드/215단계 통과.
- `CLim020924/cresero-downloads:cmoe-workspace-v1.15.60`, `cresero-main` Worker `12aa72ba-d218-4bb1-b38d-9af557daf868` 100%. 최종 공개 파일 145,639,355 bytes, SHA-256 `885DC8D6BF47EFE1CABF414363FDFAF6B7A88EE9FB26254714A88A8A6EFD06BB`, blockmap 153,072 bytes, FileVersion 1.15.60, Authenticode `NotSigned`. 다운로드 페이지와 전체 파일 재다운로드, 표준 피드 SHA-512, Range 206 및 구/신 blockmap 검증.
