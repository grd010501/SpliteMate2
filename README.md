# SplitMate v4 (서버 버전)

CS381 프로젝트 — 모두가 가능한 날짜를 찾고, 비용을 공평하게 나누는 웹앱입니다.
v3까지는 계정이 브라우저 안(localStorage)에만 저장됐지만, v4는 **서버(Node + Express + SQLite)에 계정과 데이터가 저장돼서 어느 브라우저·기기에서든 같은 계정으로 로그인**할 수 있어요.

## v3에서 달라진 점

- 샘플 계정(mina, jun, sora, theo)과 샘플 그룹·일정·지출을 모두 삭제했어요. 서버를 처음 켜면 계정도 그룹도 0개입니다.
- 샘플 안내 영역, 로그인 화면의 샘플 계정 버튼, "Reset to sample data" 메뉴와 확인창도 없앴어요.
- 금액 단위: **통화는 그룹마다 하나**예요(그룹 멤버가 같은 금액을 봐야 하니까요). 그룹을 만들 때 `통화`(달러 $ / 원 ₩)를 고르고, 한국어 화면에서는 기본값이 원, 영어 화면에서는 달러예요. 원은 소수점 없이 `₩12,000`처럼 표시하고 입력도 정수만 받아요.
- 계정·그룹·일정·지출·정산은 모두 서버가 검증하고 저장합니다. 다른 기기에서 바뀐 내용은 8초 안팎에 자동으로 화면에 나타나요.

## 실행하기

Node.js **22 이상**이 필요해요. 데이터베이스 모듈(better-sqlite3)은 완성된 바이너리가 함께 들어 있어서 C++ 컴파일러 같은 건 필요 없어요 (그래서 `.npmrc`에 `ignore-scripts=true`가 들어 있어요. 지우지 마세요).

```bash
npm install
npm start
```

브라우저에서 http://localhost:3000 을 열면 됩니다. 데이터는 `data/splitmate.db` 파일 하나에 저장돼요.

```bash
npm test      # API·계산 테스트 48개
npm run reset-password -- <User ID> <새 비밀번호>   # 비밀번호를 잊었을 때 (운영자용)
```

### 같은 와이파이의 다른 기기(폰 등)에서 열어 보기

서버는 기본으로 `0.0.0.0`에서 대기하니까, 컴퓨터의 내부 IP(예: `192.168.0.12`)를 확인해서 폰 브라우저에 `http://192.168.0.12:3000` 을 입력하면 같은 계정으로 로그인돼요.
이 방식은 `http`라서 비밀번호가 암호화되지 않아요. 집·학교 같은 내부망에서 시험하는 용도로만 쓰세요.

## 인터넷에 올리기 (어디서든 로그인)

다른 도시의 친구도 쓰려면 서버를 인터넷에 올려야 해요. 필요한 것은 세 가지예요.

1. Node 22 이상을 돌릴 수 있는 호스팅 (Render, Railway, Fly.io, VPS 등).
   - 설치 명령: `npm install` · 시작 명령: `npm start`
2. **영구 디스크(볼륨)**: 디스크를 한 곳(예: `/data`)에 붙이고 `DATA_DIR=/data` 로 지정하세요.
   디스크가 영구 저장이 아니면 서버가 재시작될 때 계정과 데이터가 사라져요. 플랫폼마다 무료 플랜의 디스크 정책이 다르니 꼭 확인하세요.
3. **HTTPS**: 대부분의 호스팅이 기본으로 제공해요. HTTPS 뒤에서는 로그인 쿠키에 `Secure`가 자동으로 붙어요.

인스턴스는 **1개만** 돌리세요. SQLite 파일 하나를 쓰는 구조라 여러 대로 늘리면 안 됩니다.

### 환경 변수

| 이름 | 기본값 | 설명 |
| --- | --- | --- |
| `PORT` | `3000` | 대기 포트 (호스팅이 자동으로 정해 주는 경우가 많아요) |
| `HOST` | `0.0.0.0` | 대기 주소. 내 컴퓨터에서만 열려면 `127.0.0.1` |
| `DATA_DIR` | `./data` | SQLite 파일을 둘 폴더 (영구 디스크 경로로 지정) |
| `TRUST_PROXY` | 자동 | 프록시 뒤에서는 `1`. Render·Railway·Fly 등은 자동으로 `1`로 동작해요. 끄려면 `0` |
| `COOKIE_SECURE` | 꺼짐 | `1`이면 항상 `Secure` 쿠키 (HTTPS 전용으로 운영할 때) |

`TRUST_PROXY`가 맞지 않으면 모든 접속자가 같은 주소로 보여서 로그인 시도 제한을 함께 쓰게 돼요. 서버 로그에 경고가 뜨면 `TRUST_PROXY=1`을 설정하세요.

## 백업과 초기화

- 백업: 서버를 멈추고 `data/` 폴더를 통째로 복사하세요(`splitmate.db`, `-wal`, `-shm`). 서버를 켠 채로 하려면 `sqlite3 data/splitmate.db ".backup backup.db"`.
- 전부 지우고 처음부터: 서버를 멈추고 `data/` 폴더를 삭제한 뒤 다시 시작하세요.

## 폴더 구조

```
server/server.js    API와 정적 파일, 보안 헤더 (입력 검증과 권한 확인은 여기서 해요)
server/db.js        SQLite 스키마, 화면용 state 만들기
server/auth.js      scrypt 비밀번호, 세션 쿠키, 요청 제한
public/             화면 (index.html, css, js)
public/js/calc.js   날짜·금액·분할·정산 계산 (브라우저와 서버가 같은 파일을 써요)
public/js/rules.js  User ID·비밀번호 규칙 (브라우저와 서버 공용)
public/js/api.js    서버 호출과 화면용 데이터 사본, 계정 함수
public/js/lang-ko.js  한국어 문구
tests/              node:test 테스트
```

## 동작 방식

- **로그인**: 로그인하면 서버가 무작위 세션 값을 만들어 쿠키(`HttpOnly`, `SameSite=Lax`, 30일)로 보내요. 서버에는 그 값의 해시만 저장하고, 로그아웃하면 그 기기의 세션만 끝나요. 기기마다 세션이 따로예요.
- **화면 갱신**: 화면은 서버가 준 상태(내 정보, 내 그룹, 같은 그룹 사람들)를 복사해 두고 그립니다. 모든 변경은 서버에 먼저 보내고, 성공하면 서버 응답으로 화면을 갱신해요. 탭이 보이는 동안 8초마다 최신 상태를 확인하고, 입력 중이거나 확인창이 열려 있으면 그동안은 화면을 바꾸지 않아요. 연결이 끊기면 트레이에 `연결 끊김`이 뜨고, 돌아오면 자동으로 이어져요.
- **세션이 끝났을 때**: 다른 기기에서 로그아웃하거나 세션이 만료되면 다음 확인 때 Log in 화면으로 이동하고 안내 문구가 나와요.

### 누가 무엇을 할 수 있나

| 동작 | 권한 |
| --- | --- |
| 그룹 보기·일정·지출 | 그 그룹의 멤버만 (멤버가 아니면 그룹이 있다는 사실도 안 보여요) |
| 그룹 이름 변경, 멤버 추가, 지출 추가·수정·삭제 | 그룹 멤버 누구나 |
| 그룹 삭제, 멤버 제거 | 그룹 소유자만 (소유자 본인은 제거 불가, 지출·정산에 포함된 멤버는 먼저 그 기록을 지워야 제거 가능) |
| 멤버 표시 이름 변경 | 본인, 또는 소유자 |
| 가능 날짜 표시 | **본인 답변만** (서버가 요청한 사람의 답변으로만 저장해요) |
| Settled 체크(정산 기록) | 돈을 보내는 사람과 받는 사람 (금액은 화면이 아니라 서버가 현재 정산 결과로 계산해요) |
| 정산 취소 | 관련된 두 사람, 또는 기록한 사람 |

## API 요약

모든 변경 요청(POST/PUT/PATCH/DELETE)은 JSON이고 `X-Requested-With: splitmate` 헤더가 있어야 해요(다른 사이트에서 몰래 보내는 요청 방지). 오류는 `{ "error": { "code", "message", "vars", "field" } }` 형태이고, `message`는 화면이 번역하는 영어 키예요.

```
GET    /api/state                      내 정보 + 내 그룹 전체 (ETag 지원)
POST   /api/signup  /login  /logout
GET    /api/check-id?id=                User ID 사용 가능 여부
GET    /api/stats                       Welcome 화면의 계정·그룹 수
POST   /api/groups                      { name, currency: "USD" | "KRW" }
PATCH  /api/groups/:gid                 { name }
DELETE /api/groups/:gid
POST   /api/groups/:gid/members         { id }
PATCH  /api/groups/:gid/members/:uid    { name }
DELETE /api/groups/:gid/members/:uid
PUT    /api/groups/:gid/availability    { dates: ["2030-03-01"], status: "A" | "M" | "U" | "X" }
POST   /api/groups/:gid/expenses        { item, amount, payer, mode, participants, manual }
PUT    /api/groups/:gid/expenses/:eid
DELETE /api/groups/:gid/expenses/:eid
POST   /api/groups/:gid/payments        { from, to }
DELETE /api/groups/:gid/payments/:pid
```

금액(`amount`)은 가장 작은 단위의 정수예요: 달러는 센트(`1250` = $12.50), 원은 원(`12000` = ₩12,000).

## 보안 메모

- 비밀번호는 scrypt(솔트 포함)로 해시해서 저장하고, 로그인·세션 값은 서버 로그나 DB에 원문으로 남지 않아요.
- 로그인 실패는 주소+ID 기준으로 제한하고, 가입·ID 조회·전체 요청도 속도를 제한해요.
- 응답에는 CSP(스크립트는 같은 출처만), `nosniff`, `frame-ancestors 'none'` 등이 붙어요. 화면은 사용자가 입력한 이름을 항상 텍스트로만 그려요.
- jQuery는 외부 CDN 대신 `public/js/vendor/jquery.min.js`(3.7.1, MIT)로 함께 들어 있어요. 글꼴만 Google Fonts에서 불러와요.

## 알려진 한계 (이번 범위에 넣지 않았어요)

- 사용자가 직접 하는 비밀번호 찾기·재설정은 없어요 (이메일을 받지 않아요). 서버를 운영하는 사람이 `npm run reset-password -- <User ID> <새 비밀번호>` 로 바꿔 줄 수 있어요 (그 계정의 모든 로그인이 끝나요).
- 계정 삭제, 그룹 나가기, 그룹 통화 변경은 없어요. 통화는 만들 때 한 번만 정해요.
- 서버 1대(SQLite) 기준이에요. 요청 제한은 서버 메모리에 있어서 재시작하면 초기화돼요.
- 8초마다 확인하는 방식이라 실시간 푸시는 아니에요.

## 문구 · 표시 바꾸기

- 한국어 문구: `public/js/lang-ko.js` (영어 문장이 키예요).
- 원화를 `12,000원` 형태로 보여 주고 싶으면 `public/js/calc.js`의 `money()` 맨 앞에 한 줄을 넣으세요:
  `if (curOf(cur) === 'KRW') return Math.round(a).toLocaleString('ko-KR') + '원';`
  (`signed()`는 `₩`를 쓰는 부분을 같은 방식으로 바꾸면 돼요.)
