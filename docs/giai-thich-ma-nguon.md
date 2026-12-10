# Giải thích mã nguồn Lab 2.5

Tài liệu đi theo một chào bán từ lệnh `offer` đến bản mã, bằng chứng Groth16, ký quỹ, thanh toán và tải tệp. Điểm cần theo dõi là cùng một bộ dữ liệu đi qua JavaScript, Circom và Solidity. Thứ tự tín hiệu công khai và cách biểu diễn từng byte phải nhất quán giữa các lớp để hợp đồng xác minh được bằng chứng và Bob khôi phục đúng tệp.

## 1. Điểm vào và sơ đồ mã nguồn

| File | Đọc để hiểu |
| --- | --- |
| [`package.json`](../package.json) | Các lệnh `setup`, `start`, `trade`, `test`, `demo`. |
| [`src/cli.mjs`](../src/cli.mjs) và [`src/client.mjs`](../src/client.mjs) | Tham số người dùng, đối chiếu điều khoản, ký giao dịch và gọi API. |
| [`src/crypto.mjs`](../src/crypto.mjs) và [`circuits/file-sale.circom`](../circuits/file-sale.circom) | Cách đóng gói byte, băm, mã hóa, chứng minh và giải mã. |
| [`contracts/FileEscrow.sol`](../contracts/FileEscrow.sol) | Quy tắc chào bán, nhận ký quỹ, chi trả và hoàn tiền. |
| [`src/start.mjs`](../src/start.mjs), [`src/gateway.mjs`](../src/gateway.mjs) và [`src/chain.mjs`](../src/chain.mjs) | Khởi động node, hợp đồng được triển khai ra sao, cách nhận lệnh riêng và ghi block. |
| [`scripts/setup.mjs`](../scripts/setup.mjs), [`scripts/demo.mjs`](../scripts/demo.mjs) và [`test/trade.test.mjs`](../test/trade.test.mjs) | Tạo artifact, chạy CLI hai vai trò và kiểm tra kết quả tự động. |

```text
offer  → crypto.proveOffer → client.sendCall → gateway → FileEscrow.createOffer
fund   → client.checkTerms → client.sendCall → gateway → FileEscrow.fund
claim  → đọc tệp khóa      → client.sendCall → gateway → FileEscrow.claim
download → ký yêu cầu giao khóa → gateway → crypto.recoverFile → ghi tệp
refund → client.sendCall → gateway → FileEscrow.refund
```

## 2. Từ mã nguồn đến node đang chạy

### `scripts/setup.mjs` tạo artifact

1. Tải Powers of Tau và đối chiếu BLAKE2b-512. Trên Windows, script tải trình biên dịch Circom x64 và kiểm SHA-256 của tệp thực thi. Trên hệ điều hành khác, script gọi `circom2` từ npm.
2. Biên dịch `file-sale.circom` thành `build/file-sale.r1cs` chứa ràng buộc và `build/file-sale_js/file-sale.wasm` tính nhân chứng.
3. Tạo `build/file-sale.zkey` bằng Groth16 và một đóng góp ngẫu nhiên của lab. Nếu zkey đã có, script giữ file này và xác minh lại với R1CS hiện tại. Proving key phải khớp mạch và verifier.
4. Xuất `build/Groth16Verifier.sol` từ zkey. Biên dịch verifier và `FileEscrow.sol` với `solc` để ghi ABI và bytecode vào `build/contracts.json`. Cả CLI và node đọc ABI này khi mã hóa hoặc giải mã lời gọi.

`verifyProof` trong verifier sinh tự động kiểm tra các tín hiệu nằm trong miền phần tử trường, gộp đầu vào với verification key, rồi dùng phép ghép cặp của EVM để xác minh proof. Đây là một artifact do `setup` sinh ra. Mã chủ động mô tả điều kiện của lab nằm trong mạch Circom và `FileEscrow.sol`. [Quy trình tạo và xuất verifier của snarkjs](https://github.com/iden3/snarkjs)

### `src/start.mjs` và `src/chain.mjs` dựng mạng

`start.mjs` đọc `--data`, `--fund`, `--port` và `--block-ms`, rồi mở cổng trên `127.0.0.1:8546` theo mặc định. Node tạo block khi nhận giao dịch và định kỳ khoảng 3 giây. Deadline dựa trên chiều cao block nên số giây thực tế có thể thay đổi theo lưu lượng giao dịch.

`startChain` tạo Ganache trong tiến trình với chain ID 31337, hardfork Shanghai và chế độ ghi giao dịch ngay. Ví vận hành lần lượt triển khai Poseidon một đầu vào, Groth16 verifier và escrow tại các nonce triển khai 0, 1, 2. Khi khởi động lại với cùng `--data`, mã tra lại hợp đồng từ địa chỉ suy ra theo ví vận hành và nonce, rồi kiểm tra bytecode verifier đang lưu. `--fund` cấp 10 ETH thử nghiệm cho địa chỉ có số dư bằng 0. Ví Alice/Bob do người dùng tạo riêng, còn ví vận hành cấp ETH thử nghiệm và triển khai hợp đồng.

## 3. Biểu diễn tệp và mạch chứng minh

### `src/crypto.mjs`

- **`pack(file)`** duyệt từng byte và chèn vào một trong 32 từ `BigInt`. Ví dụ, hai byte `01 02` thành từ `0x0201`. Dùng `BigInt` để giữ nguyên độ chính xác của số 248 bit.
- **`fileHash` và `digestFile`** tính Poseidon cho hai nửa 16 từ rồi băm chung với độ dài. Giá trị digest CLI in ra là số thập phân của một phần tử trường.
- **`randomNonce` và `randomKey`** lấy ngẫu nhiên từ `node:crypto`. Nonce chào bán là 128 bit. Khóa được sinh bằng cách lấy mẫu lại cho đến khi thuộc `(0, FIELD)`. Nonce của chào bán khác nonce giao dịch Ethereum quản lý thứ tự giao dịch của từng tài khoản.
- **`offerId`** dùng `keccak256(abi.encode(seller, buyer, nonce))`. JavaScript mã hóa với kiểu `address, address, uint128` để ID khớp hợp đồng. Keccak ở đây nhận diện chào bán, còn Poseidon kiểm tra nội dung tệp.
- **`proveOffer`** kiểm tra tệp khớp digest đã thỏa thuận, tạo `keyHash` và bản mã, gọi `groth16.fullProve`, rồi so sánh thứ tự tín hiệu trả về. Hàm đổi thứ tự hai thành phần trong từng cặp tọa độ của `proof.pi_b` để khớp cách verifier Solidity nhận dữ liệu.
- **`recoverFile`** tái tạo mặt nạ, trừ theo modulo `FIELD`, đọc lại 31 byte little-endian cho mỗi từ, cắt về độ dài đã cam kết và kiểm tra lại phần đệm lẫn digest trước khi trả về bộ đệm bản rõ.

### `circuits/file-sale.circom`

Mạch định nghĩa những điều phải đúng trong proof. `Num2Bits(248)` ràng buộc mỗi từ về đúng 248 bit. Với mỗi độ dài khả dĩ, `endAt[i]` kiểm tra `length == i`. `padding[i]` cộng dồn các tín hiệu `endAt` nên bằng 1 tại và sau điểm kết thúc tệp. Những ràng buộc sau buộc độ dài thuộc đoạn 0–992 và mọi byte đệm bằng 0.

```circom
padding[992] === 1;
// Ở trong vòng lặp qua từng từ và từng byte
byteValue * padding[31 * i + j] === 0;
```

Sau khi kiểm tra biểu diễn, mạch buộc digest khớp Poseidon của bản rõ, `keyHash` khớp Poseidon của khóa và từng từ bản mã khớp tổng của bản rõ với mặt nạ trong trường. CLI sinh khóa khác 0 và hợp đồng cũng kiểm tra điều kiện này ở `claim`. Điều kiện khác 0 nằm tại các lớp đó, còn mạch ràng buộc quan hệ của khóa với cam kết và bản mã.

| Vị trí tín hiệu | Ý nghĩa | Solidity lấy từ |
| --- | --- | --- |
| 0 | `seller` | `uint160(msg.sender)` |
| 1 | `buyer` | `uint160(terms.buyer)` |
| 2–5 | `nonce`, `length`, `digest`, `keyHash` | `terms` |
| 6–37 | `ciphertext[0]` đến `ciphertext[31]` | Mảng bản mã trong calldata |

`key` và `words[32]` là đầu vào riêng của mạch. `price` và `deliveryBlocks` là điều khoản thanh toán. Nếu đổi định dạng mạch, cần đồng bộ `crypto.mjs`, thứ tự ở `createOffer` và bộ tham số Groth16 cùng verifier được tạo lại.

## 4. Quy tắc trong `FileEscrow.sol`

Hợp đồng lưu `mapping(bytes32 => Offer)`. Một `Offer` gồm Alice, `Terms`, trạng thái, chiều cao hết hạn, khóa mở và mảng bản mã. Giá được lưu theo wei. Mặc định enum `Missing` có giá trị 0 để nhận diện ID chưa được tạo. Constructor cố định địa chỉ verifier và hợp đồng băm khóa bằng biến `immutable`.

| Hàm | Điều kiện và thay đổi trạng thái |
| --- | --- |
| `createOffer` | Kiểm tra địa chỉ Bob, độ dài tối đa, giá dương và thời hạn từ 3 đến 100.000 block. Tính ID từ `msg.sender`, Bob và nonce. Loại ID trùng và proof sai. Sau khi xác minh, lưu bản mã, điều khoản và trạng thái `Open`. |
| `fund` | Hàm `payable`, chỉ nhận từ Bob khi `Open` và `msg.value` bằng đúng giá. Chuyển sang `Funded`, tính `deadlineBlock` từ block thực sự chứa `fund`. |
| `claim` | Chỉ Alice gọi khi `Funded`, block hiện tại nhỏ hơn deadline và khóa thuộc miền hợp lệ, khớp Poseidon đã cam kết. Đặt `Paid`, lưu khóa, chuyển đúng giá cho Alice. |
| `refund` | Chỉ Bob gọi khi `Funded` và block hiện tại từ deadline trở đi. Đặt `Refunded` rồi chuyển đúng giá cho Bob. |

`claim` và `refund` đều cập nhật trạng thái trước khi gọi chuyển ETH. Lần gọi khác vào cùng ID sau đó gặp trạng thái cuối và bị chặn. Nếu chuyển tiền trả về thất bại, `revert TransferFailed()` hoàn tác toàn bộ thay đổi của giao dịch. Các event `Offered`, `Funded`, `Paid`, `Refunded` ghi nhận các lần chuyển trạng thái. `getOffer` trả cả cấu trúc lưu trữ cho bên đọc node. Cổng HTTP phải tự lọc khóa ở đường đọc trạng thái.

## 5. Lệnh CLI, ký giao dịch và xác thực tải tệp

`cli.mjs` dùng `parseArgs` để yêu cầu đủ đối số của từng lệnh. `wallet` sinh ví thử nghiệm, `digest` đọc tệp và tính digest. `offer` tạo nonce, khóa và proof, rồi ghi tệp khóa có ID, chain ID, địa chỉ hợp đồng và người bán trước khi gửi giao dịch. `writeNew` dùng cờ `wx` để báo lỗi khi tên tệp đã tồn tại. `claim` kiểm tra tệp khóa có thuộc đúng mạng/hợp đồng/ví đang dùng và ước lượng block kế tiếp còn hợp lệ.

Khi Bob dùng `fund`, `checkTerms` kiểm tra trạng thái `Open` trước, sau đó mới so địa chỉ, digest, giá và số block. `parseEther` chuyển giá ETH thành wei. `signCall` đọc tham số mạng và nonce tài khoản, mã hóa hàm với ABI, rồi ký giao dịch bằng khóa ví tại máy người dùng. `sendCall` gửi giao dịch đã ký, còn `download` ký một thông điệp riêng dùng để xác thực quyền đọc.

### `gateway.mjs` tiếp nhận yêu cầu

| API | Cách xử lý |
| --- | --- |
| `GET /network`, `/block`, `/account/<address>` | Trả thông tin mạng, chiều cao và số dư/nonce cần cho CLI. |
| `GET /offer/<id>` | Đọc `getOffer`, trả điều khoản, trạng thái và bản mã. Trường `key` luôn bị thay thành `null`. |
| `POST /transactions` | Kiểm tra JSON và giao dịch hex, rồi chuyển sang `chain.submit`. |
| `POST /delivery` | Khôi phục người ký từ thông điệp gồm chain ID, hợp đồng và ID. Chỉ trả dữ liệu có khóa cho đúng ví Bob khi trạng thái đã là `Paid`. |

`chain.submit` giải mã giao dịch đã ký và kiểm tra người gửi, hợp đồng đích, chain ID, loại giao dịch, gas, số dư, nonce và tên hàm. Nó mô phỏng bằng `eth_call` ở block hiện tại để lấy lỗi hợp đồng trước khi gửi giao dịch thật. Với `claim`, mô phỏng ở block hiện tại chưa đủ vì lệnh thực thi ở block kế tiếp. Mã kiểm thêm `height + 1 >= deadlineBlock` và loại lệnh khi đúng điều kiện này. `serialize` dùng chung cho `submit` và `mineBlock` để bộ hẹn giờ không tạo block chen giữa kiểm tra và gửi lệnh. `mineSigned` chỉ trả kết quả thành công khi đã đọc receipt có trạng thái thành công.

API lỗi chỉ trả các thông báo đã chọn, tránh gửi thiếu kiểm soát dữ liệu RPC có thể chứa khóa trong calldata. `download` dùng khóa từ `/delivery` để gọi `recoverFile` và chỉ ghi tệp sau khi kiểm tra digest.

## 6. Cách đọc demo, kiểm thử và thông báo lỗi

`scripts/demo.mjs` chạy CLI thành các tiến trình con, tạo hai ví, cấp ETH thử nghiệm, tạo chào bán, ký quỹ, claim, tải tệp và dùng `assert.deepEqual` để so byte. Demo in ID chào bán, các receipt và đường dẫn tệp nhận được. `test/trade.test.mjs` dùng thêm ví Eve để kiểm tra vai trò và dùng cổng HTTP, proof thật, bytecode Solidity thật. Các kiểm tra số dư tính cả `gasUsed × gasPrice` để phân biệt giá với phí giao dịch.

Bốn bài kiểm thử con đi lần lượt qua dữ liệu chào bán sai, kiểm tra trước thanh toán, thanh toán/khôi phục tệp và hết hạn sau khi khởi động lại. Ở kịch bản cuối, Node test tạo block thủ công đến sát hạn để kiểm tra đúng biên theo chiều cao. Lần kiểm tra gần nhất cho kết quả 5 mục đạt và 0 thất bại, gồm kiểm thử tổng và bốn kiểm thử con.

| Thông báo | Bước phát sinh | Cách đọc |
| --- | --- | --- |
| `Thiếu --wallet` hoặc `Option '--digest <value>' argument missing` | Đọc đối số CLI | Lệnh thiếu ví hoặc dừng ngay sau tên tùy chọn. Phải truyền đủ đối số trước khi CLI gọi API. |
| `Chào bán không ở trạng thái Open.` | `checkTerms` | Kiểm tra trạng thái chạy trước so giá. Chào bán `Paid` đã hoàn tất. Thử sai giá trên chào bán mới còn `Open`. |
| `Chào bán không khớp địa chỉ, digest, giá hoặc thời hạn đã thỏa thuận.` | `checkTerms` | Chào bán đang `Open` nhưng ít nhất một giá trị Bob nhập khác điều khoản lưu trong hợp đồng. |
| `InvalidProof`, `WrongAmount`, `InvalidKey` | Mô phỏng hàm hợp đồng | Các kiểm tra bằng chứng, số tiền hoặc khóa từ chối lệnh trước khi cổng gửi lên EVM. |
| `ClaimExpired`, `RefundTooEarly` | Kiểm tra deadline ở cổng hoặc hợp đồng | So chiều cao trả về bởi `trade -- block` với `deadlineBlock` của chào bán. |

Xem lệnh chạy tay trong [README](../README.md) và phần phân tích giả định, ưu nhược điểm và khả năng mở rộng trong [tài liệu thiết kế lab](thiet-ke-lab.md).
