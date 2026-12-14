# Bàn giao frontend · Pipeline của Chat và so sánh benchmark

Một lượt Chat có hai phần trên cùng giao diện. Câu trả lời xuất hiện theo từng đoạn. Ngay khi nhận `REQUEST_COMPLETED`, bên dưới câu trả lời hiển thị pipeline của chính lượt Chat đó, kèm token usage, thông tin cache và thời gian. Người dùng mở tab **Benchmark** để chọn hai lượt thuộc cùng nhóm và xem kết quả đối chiếu giữa **Không LMCache** và **Có LMCache**.

Dùng base URL đã cấu hình cho frontend, với prefix `/api/v1` đúng một lần. Ví dụ dưới đây dùng đường dẫn đầy đủ từ host. Dùng JWT của phiên đăng nhập hiện tại cho Chat cần lưu vào lịch sử cá nhân, tra trace, export và benchmark. Chat ẩn danh vẫn hiển thị pipeline từ chính SSE của lượt đang mở. [Hợp đồng Backend](INFERENCE_OBSERVABILITY.md) · [Tích hợp Chat hiện tại](FRONTEND_API_INTEGRATION_GUIDE.md).

## 1. Pipeline gắn với câu trả lời

~~~text
Câu trả lời của trợ lý
  … nội dung đã nhận …

Quá trình xử lý                                      Đã trả lời
  [Tiếp nhận] — [Chuẩn bị] — [Kiểm tra cache] — [Xử lý KV và prefill] — [Sinh và trả lời]
  Token đầu tiên   387 ms     Tổng thời gian   490 ms     Token dùng lại   16
  Nguồn cache      Chưa xác định
  [Xem các bước]  [Tải JSON]  [Mở so sánh benchmark]
~~~

Các số trong phác thảo chỉ để minh họa bố cục. Trên desktop dùng hàng thẻ hoặc stepper có nhãn. Trên mobile xếp dọc theo cùng thứ tự đọc. Khi chọn một thẻ, mở chi tiết bên dưới hoặc trong drawer. Thẻ hiển thị tên bước, trạng thái, thời gian quan sát được, số token nếu có và nguồn phép đo. Hai nút tải trace và mở benchmark chỉ khả dụng khi người dùng có JWT và dữ liệu tương ứng.

| Nhóm hiển thị | `stageType` |
| --- | --- |
| Tiếp nhận | `REQUEST_RECEIVED` |
| Chuẩn bị | `TOKENIZATION` |
| Kiểm tra cache | `GPU_PREFIX_LOOKUP`, `EXTERNAL_CACHE_LOOKUP`, `L1_CACHE_LOOKUP`, `L2_CACHE_LOOKUP` |
| Xử lý KV và prefill | `SCHEDULING`, `KV_CACHE_RETRIEVAL`, `KV_CACHE_RESTORE`, `PREFILL` |
| Sinh và trả lời | `DECODE`, `RESPONSE_COMPLETED` |
| Lưu KV | `KV_CACHE_STORE`. Hiển thị riêng dưới nhóm xử lý KV, gắn nhãn «Bất đồng bộ» khi `executionMode=ASYNCHRONOUS`. |

Các nhóm là cách đọc luồng logic. Trong chi tiết, dùng `stageId` làm key, `parentStageId` để lồng bước con và `sequence` để sắp xếp mặc định. Khi hai bước có khoảng thời gian chồng nhau, đặt chúng trên các hàng riêng của cùng trục thời gian. Khi chỉ có `durationMs`, hiện số ngay trên thẻ. Khi chỉ có timestamp của một mốc, hiện điểm trên trục. Khi thiếu cả hai, chỉ hiện trạng thái. Không chia `endToEndLatencyMs` cho các bước để vẽ độ dài thanh.

| `status` | Nhãn trên UI | Cách hiển thị |
| --- | --- | --- |
| `PENDING` | Chờ xử lý | Viền trung tính. |
| `RUNNING` | Đang xử lý | Spinner khi backend xác nhận bước này đang chạy. |
| `COMPLETED` | Đã hoàn tất | Dấu kiểm và số liệu đã có. |
| `SKIPPED` | Đã bỏ qua | Màu trung tính và mô tả nếu backend trả về. |
| `FAILED` | Có lỗi | Dấu lỗi và `errorMessage` nếu có. |
| `UNKNOWN` | Chưa có dữ liệu | Nhãn trung tính, không spinner hay phần trăm. |

Khi Chat vừa hoàn thành, có thể hiện **Đã trả lời · Đang bổ sung số liệu** nếu `traceCompleteness.systemSnapshotsPending=true`. Các bước `UNKNOWN` vẫn giữ nguyên sau khi trace đã lưu. Luôn dùng nhãn chữ cùng biểu tượng để đọc được trạng thái mà không cần phân biệt màu. Khi người dùng mở chat cũ, chỉ tải pipeline sau khi chọn **Xem các bước** hoặc mở chi tiết tin nhắn có `traceId`.

### Dữ liệu trên thẻ tổng quan

- **Hiệu năng** đọc `performanceMetrics.timeToFirstTokenMs` và `endToEndLatencyMs`, định dạng ms. Nếu có `engineTimeToFirstTokenMs`, hiển thị riêng là **TTFT nội bộ vLLM**. Giữ đơn vị gốc trong dữ liệu và chỉ làm tròn ở lớp hiển thị.
- **Token** hiện `promptTokens`, `completionTokens`, `totalCachedTokens`, `newlyComputedTokens` và `cacheHitRatioPercentage` khi khả dụng. Nếu chỉ biết tổng cached tokens thì show một mục **Dùng lại từ cache**. Các ô GPU/L1/L2 dùng trường tương ứng và hiện «Chưa có dữ liệu» khi nhận `null`. Tỷ lệ 0% và cached token bằng 0 là số liệu hợp lệ.
- **Cache** hiện riêng `cacheMode` (cấu hình có hoặc không LMCache) và `cacheInformation.cacheSource` (nguồn cache của request). `cacheHit=true` và `cacheSource=UNKNOWN` hiển thị **Có cache hit · Chưa xác định tầng**. Đưa `measurementSources` và `measurementType` vào chi tiết cho các phép đo có nguồn.
- **Số liệu hệ thống** nằm trong phần có thể mở rộng, với `source`, `phase` và `sampledAt`. Hiển thị `estimatedCounterRatesPerSecond` dưới nhãn **Thông lượng hệ thống ước lượng**. Giữ `samples` hệ thống ngoài các thẻ request và không dùng chúng để điền số token theo tầng.

## 2. Ghép SSE vào từng tin nhắn

~~~mermaid
flowchart TD
    A["Gửi prompt qua POST SSE"] --> B["REQUEST_STARTED · gắn traceId"]
    B --> C["TOKEN_GENERATED · nối nội dung"]
    C --> D["REQUEST_COMPLETED · hiện pipeline"]
    B --> E["REQUEST_FAILED · giữ nội dung đã nhận"]
    C --> E
    D --> F["TRACE_UPDATED · bổ sung snapshot nếu có"]
    F --> G["TRACE_COMPLETED · thay bằng trace đã lưu"]
    D --> G
    E --> G
    D --> H["SSE đóng sớm · tải trace theo ID nếu đã đăng nhập"]
    E --> H
~~~

1. Tạo một tin nhắn trợ lý tạm theo ID phía frontend trước khi gửi. Gọi `POST /api/v1/chat/stream?events=execution` với `Content-Type: application/json`, `Accept: text/event-stream` và `Authorization: Bearer <token>` khi đăng nhập. Body gồm `prompt` và tùy chọn `model`, `maxTokens`, `sessionId`, `benchmarkGroupId`. Giữ `sessionId` trong cùng cuộc hội thoại. Mỗi lượt tạo `traceId` và `requestId` riêng.
2. Ghép event vào tin nhắn theo stream đã mở. Sau `REQUEST_STARTED`, đối chiếu `traceId` và `requestId` cho các frame tiếp theo. Dùng `eventId` để chống xử lý lặp và `sequence` để theo dõi thứ tự phát. Một content delta có thể chứa nhiều token.
3. Dùng `AbortController` riêng cho từng lượt. Khi người dùng bấm **Dừng**, hủy stream đó và giữ lại văn bản đã nhận. Tải lại trace khi cần xác nhận backend đã nhận tín hiệu hủy và đánh dấu `CANCELLED`. Không tự gửi lại POST khi kết nối đứt vì mỗi lần gửi là một lượt inference mới.

| Event | Cập nhật UI |
| --- | --- |
| `REQUEST_STARTED` | Lưu `traceId`, `requestId`, `data.sessionId`, model, mode và snapshot cấu hình. |
| `TOKEN_GENERATED` | Chỉ nối `data.response` vào bubble. Giữ nguyên khoảng trắng và xuống dòng. |
| `STAGE_STARTED`, `STAGE_UPDATED`, `STAGE_COMPLETED` | Upsert stage bằng `data.stageId`. Có thể hiện tiến độ quan sát được khi đang Chat. |
| `CACHE_INFORMATION`, `METRICS_UPDATED` | Cập nhật tương ứng phần cache và hiệu năng. |
| `REQUEST_COMPLETED` | Chốt văn bản đã stream, hiển thị pipeline từ `data.executionStages` và các số liệu từ `data`. Người dùng có thể tiếp tục Chat trong khi trace đang lưu. |
| `REQUEST_FAILED` | Hiện lỗi theo lượt, giữ nội dung đã có. Tiếp tục đọc stream để có trace lỗi nếu backend lưu được. |
| `TRACE_UPDATED` | Khi có `data.systemMetricsSnapshots`, chỉ merge phần snapshot và `traceCompleteness`. Khi có `data.code=TRACE_PERSISTENCE_UNCONFIRMED`, giữ pipeline đang có và hiện **Chưa xác nhận lưu trace**. |
| `TRACE_COMPLETED` | `data` là full trace đã lưu. Cập nhật pipeline và bật export hoặc mở benchmark nếu lượt thuộc một nhóm. |

`traceCompleteness.chatTerminal` xác nhận Chat đã qua trạng thái cuối. Để biết thành công, lỗi hay hủy, đọc `executionStatus`. Nếu stream đã đóng mà chưa nhận `TRACE_COMPLETED`, gọi `GET /api/v1/traces/{traceId}` bằng JWT và dùng trace cập nhật nhất. Endpoint này có thể trả trace đang hoàn tất. Nếu cần đợi bản đã lưu cho benchmark, làm mới danh sách trace theo `benchmarkGroupId` hoặc thử tải lại hữu hạn khi vừa nhận `404`. Tránh polling vô hạn. Khi mất kết nối trước `REQUEST_COMPLETED`, chỉ hiện **Mất kết nối** cho đến khi trạng thái lấy lại từ backend xác nhận kết quả. Với `POST /api/v1/chat`, dùng `data.traceId` rồi gọi `GET /api/v1/traces/{traceId}` để chung component pipeline.

### Đọc frame SSE trong frontend hiện có

Tích hợp parser vào lớp API đã dùng. Ví dụ JavaScript sau nhận response từ `fetch` và xử lý frame JSON, kể cả khi một chunk mạng chứa nhiều frame hoặc chỉ một phần frame. Hàm gọi kiểm tra HTTP status và điều phối event theo bảng trên.

~~~js
export async function readTraceEvents(response, onEvent) {
  if (!response.ok) throw new Error("HTTP " + response.status);
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    throw new Error("Expected an SSE response");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop() ?? "";
      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data) onEvent(JSON.parse(data));
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
~~~

Với đường dẫn stream hiện tại không có `events=execution`, frame vẫn là envelope Chat cũ. Dùng parser TraceEvent cho đúng mode. Với lỗi HTTP `401`, hiện yêu cầu đăng nhập lại. Với `503` khi observability tắt, có thể cho người dùng chọn **Gửi lại bằng Chat thường**. Khi trả `404` cho trace cũ hay trace thuộc tài khoản khác, hiện **Không tìm thấy thông tin thực thi**.

## 3. Màn hình Benchmark

Đặt tab **Benchmark** cạnh **Chat**. Trong pipeline của lượt có `benchmarkGroupId`, nút **Mở so sánh benchmark** mang theo `groupId`. Chọn sẵn lượt theo `cacheMode` nếu trace đã lưu và có `executionStatus=COMPLETED`. Với Chat không thuộc nhóm, hiện hành động **Tạo nhóm benchmark** để người dùng bắt đầu lượt mới. Backend nhận `benchmarkGroupId` lúc gửi Chat.

~~~text
Benchmark
  Nhóm thực nghiệm     [Chọn nhóm hoặc nhập ID]  [Tạo nhóm]
  Model · output tokens kỳ vọng · trạng thái cache khai báo
  Quy trình thử nghiệm

  Không LMCache        [Chọn lần chạy ▾]
  Có LMCache           [Chọn lần chạy ▾]
  [So sánh]

  Chỉ số                Không LMCache    Có LMCache    Chênh lệch
  TTFT backend               420 ms         280 ms        −140 ms
  Tổng thời gian           1.200 ms         900 ms        −300 ms
  Output tokens                  64             64              —
  Token dùng lại                  0             16              —

  Có LMCache nhanh hơn theo tổng thời gian    1,33×    −25% thời gian
  Xác minh cache hit                          Có hit, chưa xác định tầng
  [Mở trace baseline] [Mở trace LMCache]
~~~

### Tạo nhóm và ghi lượt chạy

1. Form **Tạo nhóm** gọi `POST /api/v1/benchmark/groups`. Nhận `201` và lưu `data.groupId`. Form yêu cầu model, số output tokens kỳ vọng (> 0), protocol, trạng thái GPU cache và LMCache. Các trạng thái hợp lệ là `COLD`, `WARM`, `MIXED`, `UNKNOWN`. Nếu lưu nhóm với `UNKNOWN`, phép đối chiếu của nhóm đó sẽ thiếu điều kiện. Khi xác minh được trạng thái cache, tạo nhóm mới để đo.

   ~~~json
   {
     "model": "Qwen/Qwen2.5-7B-Instruct-AWQ",
     "outputTokens": 64,
     "experimentalProtocol": "Cùng GPU và cùng prompt. GPU prefix cold trước khi đo, LMCache warm cho lượt có connector.",
     "gpuCacheState": "COLD",
     "lmCacheState": "WARM"
   }
   ~~~

2. Nút **Chat cho nhóm này** mở Chat với model và `maxTokens` đã điền từ nhóm, kèm `benchmarkGroupId` khi gửi. Dùng cùng prompt và cùng chế độ stream cho cả hai lượt. Hiển thị mode đang phục vụ qua `GET /api/v1/system` → `data.configurationSnapshot.cacheMode`. Nếu dùng từng deployment trên cùng GPU, người vận hành chuyển cấu hình theo quy trình backend. Mode của từng lượt được xác định từ `trace.cacheMode`.
3. Để mở nhóm đã tạo, dùng `GET /api/v1/benchmark/groups/{groupId}`. Có thể lấy ID nhóm từ một trace đã lưu, nhận qua URL của UI hoặc cho nhập ID. API hiện có nhận một ID nhóm cụ thể. Chờ `TRACE_COMPLETED` hay xác nhận trace đã xuất hiện trong danh sách trước khi đưa vào ô chọn lượt.

### Chọn lượt và lấy kết quả

| Mục đích | API |
| --- | --- |
| Danh sách baseline | `GET /api/v1/traces?benchmarkGroupId={groupId}&cacheMode=WITHOUT_LMCACHE&page=0&size=20` |
| Danh sách candidate | `GET /api/v1/traces?benchmarkGroupId={groupId}&cacheMode=WITH_LMCACHE&page=0&size=20` |
| So sánh hai lượt | `GET /api/v1/benchmark/comparison?groupId={groupId}&withoutTraceId={baseline}&withTraceId={candidate}` |
| Mở chi tiết mỗi lượt | `GET /api/v1/traces/{traceId}` |

Mỗi lựa chọn đọc từ `data.content[]`. Hiển thị thời điểm chạy, model, prompt/output tokens và ID ngắn. Đọc phân trang theo `totalPages`. Cho chọn hai lượt `executionStatus=COMPLETED` cùng nhóm đúng mode. Khi thiếu một mode, hiện **Chưa có lần chạy Không LMCache** hoặc **Chưa có lần chạy Có LMCache** và vô hiệu hóa nút **So sánh**. Xóa kết quả cũ khi đổi nhóm hoặc đổi cặp lượt.

Gọi API so sánh để xác nhận tính tương đương. Bảng giá trị gốc đọc từ hai trace hoặc tóm tắt trace. Với `COMPARABLE_UNDER_DECLARED_PROTOCOL`, hiển thị `ttftDifferenceMs`, `endToEndLatencyDifferenceMs`, `speedupRatio`, `performanceOverheadPercentage` và `fasterMode` từ backend. Delta là **Có LMCache − Không LMCache**. Delta âm nghĩa là giảm thời gian. `speedupRatio > 1` nghĩa là Có LMCache nhanh hơn theo e2e. Hiển thị từng trường `null` là «Chưa có dữ liệu», ví dụ TTFT ở lượt non-streaming. Dùng `fasterMode` để gắn nhãn lượt nhanh hơn hoặc **Bằng nhau** với `TIE`.

Với `INVALID`, hiện **Hai lượt chưa đủ điều kiện so sánh** và giải thích `differences`. Giữ số đo từng lượt để người dùng xem lại. Ẩn winner, speedup, cột delta và các màu tốt/xấu cho đến khi cặp lượt được xác nhận.

| Mã backend | Thông báo UI |
| --- | --- |
| `PROMPT_TOKEN_IDS_UNAVAILABLE` | Thiếu bằng chứng token IDs của prompt. Kiểm tra cấu hình trả prompt token IDs rồi chạy lại. |
| `PROMPT_TOKEN_IDS_MISMATCH` | Hai lượt có token IDs của prompt khác nhau. |
| `OUTPUT_LENGTH_MISMATCH_OR_UNAVAILABLE` | Số output tokens thực tế thiếu hoặc khác mục tiêu của nhóm. |
| `CACHE_MODES_UNVERIFIED_OR_REVERSED` | Mode của một lượt chưa xác minh hoặc cặp lượt chọn sai vị trí. |
| `CACHE_PREPARATION_UNSPECIFIED` | Chưa khai báo đầy đủ trạng thái cache trong protocol. |
| `DISTINCT_DEPLOYMENTS_REQUIRED` | Cần hai deployment ID khác nhau có metadata đã xác minh. |
| `INFERENCE_NOT_COMPLETED` | Có lượt inference chưa hoàn tất thành công. |
| `END_TO_END_LATENCY_UNAVAILABLE` | Một lượt không có tổng thời gian xử lý hợp lệ. |
| `MODEL_MISMATCH` và các mã cấu hình kết thúc bằng `_MISMATCH_OR_UNAVAILABLE` | Hiện trường cấu hình cụ thể khác hoặc còn thiếu. Với mã mới, giữ mã backend trong chi tiết lỗi. |

Hiển thị xác minh hit cho mỗi lượt từ `baselineCacheHitVerification` và `lmCacheHitVerification`. `REPORTED_HIT_SOURCE_UNVERIFIED` là **Có hit, chưa xác định tầng**, `NO_REPORTED_HIT` là **vLLM báo 0 token dùng lại**, `UNAVAILABLE` là **Chưa có dữ liệu hit**. Nếu thêm biểu đồ cột, dùng cùng thang đo giữa hai lượt cho mỗi chỉ số và giữ bảng số làm nội dung thay thế. Nút tải trace gọi `GET /api/v1/traces/{traceId}/export?format=JSON` hoặc `format=CSV` với Bearer token và tải từ blob.

## 4. Tiêu chí nghiệm thu

- Gửi Chat streaming, câu trả lời vẫn hiện theo từng đoạn. Pipeline thuộc đúng tin nhắn và mở ngay khi nhận `REQUEST_COMPLETED`. `TRACE_UPDATED` bổ sung snapshot mà không xóa nội dung đã stream.
- Mở hai lượt khác nhau trong cùng hội thoại, stage và metrics của từng lượt giữ nguyên. Reload và mở từ lịch sử lấy đúng trace qua `traceId`.
- Kiểm thử một giá trị 0, một giá trị `null` và một stage `UNKNOWN`. UI lần lượt hiện 0, «Chưa có dữ liệu» và trạng thái chưa quan sát, kể cả khi Chat đã kết thúc.
- Hủy hoặc cắt stream sau vài frame. UI giữ văn bản đã nhận, cho xem trace lỗi nếu có và không tạo lượt mới tự động.
- Tạo nhóm ngay trên UI. Sau khi có một lượt, tab Benchmark chỉ ra còn thiếu mode nào. Khi có hai lượt hợp lệ, hiển thị đúng cặp, delta và trạng thái xác minh hit.
- Đổi sang một cặp trả `INVALID`. UI nêu lý do từ backend và không giữ winner hay delta của lần trước.
- Trên desktop và mobile, pipeline, bảng benchmark và các nút xem chi tiết dùng được bằng bàn phím. Đơn vị và trạng thái đọc được bằng chữ.
