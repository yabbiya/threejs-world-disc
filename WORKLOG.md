# WORKLOG

## 2026-12-21 · 세로 녹화판 진행 바를 캡션 위로 이동
- 한 일: `index.html` 세로 녹화 전용 CSS의 `.record .timeline`을 `bottom: 23vh`(쇼츠·릴스 하단 UI 25% 안 → 가려짐)에서 `36vh`(캡션 블록 윗선 약 34.4vh 바로 위)로 옮김. 세로 영상 2개와 README 세로 미리보기 이미지 다시 만듦, README 세로판 설명에 한 줄 추가
- 결과물: `video/world-disc-12s-loop-vertical.mp4`(360프레임·12초·17.2MB), `video/world-disc-36s-3loops-vertical-small.mp4`(36초·17.3MB, 51.6MB 원본은 계속 제외), `docs/preview-vertical.jpg`
- 검증: `--sample` 4장에서 겹침·간격 확인 후 본 녹화, 녹화된 7초 프레임에서도 위치 확인. 가로 녹화·공개 데모는 `.record` + 세로 조건 밖이라 영향 없음
- 안 된 방법과 이유: 안내대로 37vh로 두니 제목 글자와 간격(약 68px)이 제목–부제 간격(약 30px)의 2배라 캡션과 따로 떠 보임 → 36vh로 내려 약 46px로 맞춤
- 다음 할 일: 없음

## 2026-12-21 · README 세로 영상 미리보기 이미지
- 한 일: 세로 12초 루프의 1·4·7·10초 프레임을 ffmpeg로 가로로 나란히 붙여 `docs/preview-vertical.jpg`(1624×720, 124KB) 제작, README 영상 절의 세로 영상 항목 아래에 추가
- 결과물: `docs/preview-vertical.jpg`, `README.md`
- 안 된 방법과 이유: 없음
- 다음 할 일: 커밋·푸시 여부 결정

## 2026-12-21 · 세로형 쇼츠(1080×1920) 영상 녹화
- 한 일: `scripts/record.mjs`에 `--vertical`(1080×1920)·`--sample`(1·4·7·10초 사진 4장만) 옵션과 `npm run record:vertical` 추가. 세로 녹화일 때만 카메라를 높여 원반을 내려다보고 중앙을 보게 함(양끝 잘림·빈 하늘 해결), 안개 절반, 시대 제목을 쇼츠 하단 UI(약 25%) 위로 올리고 글자 약 2배
- 결과물: `video/world-disc-12s-loop-vertical.mp4`(360프레임·12.000초·17.2MB), `video/world-disc-36s-3loops-vertical-small.mp4`(36초·17.2MB). 51.7MB 원본은 .gitignore로 제외. README 영상 절 갱신
- 검증: ffprobe로 해상도·프레임 수·길이 확인, 루프 이음매(358·359→0·1 프레임) 확인, 가로 샘플이 기존 미리보기와 같음(가로 녹화·공개 데모 영향 없음)
- 안 된 방법과 이유: 가로 구도 그대로 세로 녹화 → 원반 양끝 잘림·화면 절반이 빈 공간. 카메라를 높이고 가까이 두니 더 잘림 → 뒤로 더 물리고 중앙을 보게 함. 멀어지자 안개에 묻혀 바램 → 세로 녹화만 안개 농도 절반
- 다음 할 일: 커밋·푸시 여부 결정(아직 안 함)

## 2026-12-21 · README 미리보기·MIT 라이선스·Pages 액션 버전 갱신
- 한 일: 12초 루프의 1·4·7·10초 프레임을 ffmpeg로 2×2 합성해 `docs/preview.jpg`(1920×1080)를 만들어 README 소개 아래에 넣음. MIT `LICENSE` 추가 및 README 라이선스 절 추가. Pages 워크플로 액션을 checkout·setup-node v7, configure-pages v6, upload-pages-artifact v5, deploy-pages v5로 올림(태그 존재 먼저 확인). 저장소 About 홈페이지에 데모 주소 설정
- 결과물: 커밋 865aec4 · 배포 성공(Actions 실행 50641572990, 17초, 경고 주석 없음) · 홈페이지 https://yabbiya.github.io/threejs-world-disc/
- 안 된 방법과 이유: `gh run list --commit`에 짧은 커밋 번호를 넣으니 실행을 못 찾음 → 최근 실행 목록에서 번호를 찾아 `gh run watch`로 대기
- 다음 할 일: 없음 (필요하면 세로형 쇼츠 버전 녹화)

## 2026-12-20 · GitHub 공개 저장소 + 온라인 데모 배포
- 한 일: 공개 저장소 생성·업로드, GitHub Actions로 main 에 올릴 때마다 자동 빌드·배포되는 GitHub Pages 설정, README에 데모·영상 링크 추가
- 결과물: https://github.com/yabbiya/threejs-world-disc · 데모 https://yabbiya.github.io/threejs-world-disc/
- 검증: 배포 성공(Actions 실행 50517423728), 데모 페이지 콘솔 오류 0건, 6초 지점 화면 정상
- 안 된 방법과 이유: 첫 배포는 Pages를 켜기 전에 실행돼 취소됨 → Pages 활성화 후 수동 재실행. 74MB 원본 영상은 GitHub 용량 경고 때문에 제외. 커밋 작성자는 실제 메일 대신 GitHub noreply 주소 사용
- 다음 할 일: Actions의 Node 20 지원 종료 경고 → 액션 버전 올리기 검토

## 2026-12-17 · MP4 영상 녹화
- 한 일: 장면에 녹화 모드(`?record`, `__renderAt(초)`) 추가, Edge + playwright-core로 360프레임을 한 장씩 캡처해 ffmpeg로 H.264 MP4 변환하는 `scripts/record.mjs`와 `npm run record` 추가
- 결과물: `video/world-disc-12s-loop.mp4`(1920×1080·30fps·12초, 24.8MB), `video/world-disc-36s-3loops.mp4`(36초, 74.3MB)
- 검증: ffprobe로 360프레임·12.000초 확인, 6개 장면 추출해 화면 확인(시대 전환·루프 이음매 정상), 일반 재생 모드 콘솔 오류 0건
- 안 된 방법과 이유: 실시간 화면 녹화는 내장 그래픽에서 프레임이 빠질 수 있어 사용하지 않음. 정식 Playwright는 브라우저를 따로 내려받아야 해서 설치된 Edge를 쓰는 playwright-core로 대체
- 다음 할 일: 필요하면 세로형(1080×1920) 쇼츠 버전, 자막 없는 버전 녹화

## 2026-12-17 · World Disc 12초 루프 3D 장면 제작
- 한 일: Vite + Three.js r187로 "원반 위 인류 문명 진화사" 12초 무한 루프 장면 제작 (숲·모닥불 → 산업혁명 → AI 네온 도시 → 덩굴 덮인 폐허). 시대별 조명/안개/하늘 혼합, 빛 번짐(Bloom), 드래그 둘러보기, 일시정지·전체화면, 동작 줄이기 대응. 단일 HTML로 빌드.
- 결과물: `dist/index.html`(더블클릭 실행), 소스 `src/main.js`, `index.html`, 설명 `README.md`
- 검증: 0·1.5·3·6·7.6·9·11.95초 화면 확인, 콘솔 오류 0건, file:// 로 단일 파일 재생 확인, legacy-scan 1건 → `toSorted()`로 고쳐 0건
- 안 된 방법과 이유: 일반 Vite 빌드는 서버 없이 열면 막힘 → 단일 파일 플러그인 사용. 진짜 전체화면 자동 전환은 브라우저가 클릭 없이는 막음 → 창 꽉 채움 + 더블클릭 전환. 미리보기 창이 숨겨져 있어 실제 FPS(초당 프레임)는 측정 못 함.
- 다음 할 일: 실제 화면에서 FPS 확인(느리면 그림자 해상도 2048→1024, 픽셀 비율 1.5→1.25), 필요 시 영상(MP4) 녹화용 내보내기 추가
