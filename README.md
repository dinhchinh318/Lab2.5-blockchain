# Lab 2.5 · Mua bán tệp số bằng ETH

Alice đăng bản mã và bằng chứng Groth16 lên hợp đồng ký quỹ trên Ethereum cục bộ (Ganache). Bob đối chiếu digest của tệp, giá và thời hạn trước khi khóa ETH. Hợp đồng công bố khóa trong cùng giao dịch chuyển ETH cho Alice. Bob dùng ví đã ký quỹ để tải và giải mã tệp. Nếu giao dịch quá hạn, Bob có thể gọi hoàn tiền.

Hệ thống hỗ trợ tệp nhị phân từ 0 đến **992 byte**. Điều kiện hợp lệ là `V(m) = 1` khi digest Poseidon của `m` bằng giá trị `d` Bob đã biết từ trước. Hai bên dùng ETH thử nghiệm và cổng giao dịch riêng trên máy lab.

## Cài đặt và chạy nhanh

Yêu cầu Node.js 22 trở lên, npm và Internet khi cài lần đầu. Chạy tại thư mục gốc. Trên Windows dùng `npm.cmd` trong PowerShell. Trên Linux hoặc macOS dùng `npm`.

```powershell
npm.cmd ci
npm.cmd run setup
npm.cmd test
npm.cmd run demo
```

`setup` tải tệp Powers of Tau khoảng 38 MB, kiểm tra mã BLAKE2b-512 và tạo khóa chứng minh cục bộ. Trên Windows, lệnh cũng tải bản dành cho x64 của Circom 2.2.3 và kiểm tra SHA-256. Quá trình biên dịch và tạo khóa có thể mất vài phút. Ganache có thể hiện thông báo dùng triển khai Node.js thay cho µWS trên Node 22.

`demo` dựng một chuỗi riêng, chạy các lệnh Alice và Bob qua API, rồi kiểm tra tệp nhận được giống từng byte với tệp gốc. Đường dẫn tệp nhận được xuất hiện cuối log.

## Thực hành với hai ví

### 1. Tạo ví, tính digest và chạy node

Chạy một lần trong cửa sổ PowerShell thứ nhất.

```powershell
$alice = npm.cmd --silent run trade -- wallet --out .local/alice.json
$bob = npm.cmd --silent run trade -- wallet --out .local/bob.json
npm.cmd run start -- --fund $alice --fund $bob
```

Node cấp 10 ETH thử nghiệm cho mỗi địa chỉ mới, lưu dữ liệu ở `.local/network`, và lắng nghe tại `http://127.0.0.1:8546`. Mặc định node tạo block khi có giao dịch và mỗi 3 giây khi rảnh. Giữ cửa sổ node mở trong lúc thao tác. Khi chạy lại với cùng thư mục dữ liệu, có thể dùng `npm.cmd start` để tiếp tục giao dịch cũ. Dùng `--data <thư-mục-mới>` nếu muốn tạo chuỗi riêng.

Trong cửa sổ thứ hai, đọc địa chỉ công khai và tính digest mẫu. Trong giao dịch thật, Bob lấy digest qua nguồn đáng tin cậy từ trước. Việc chạy lệnh trên tệp mẫu chung chỉ để thiết lập đầu vào cho demo.

```powershell
$alice = (Get-Content .local/alice.json -Raw | ConvertFrom-Json).address
$bob = (Get-Content .local/bob.json -Raw | ConvertFrom-Json).address
$digest = npm.cmd --silent run trade -- digest --file examples/message.txt
```

### 2. Alice tạo chào bán, Bob ký quỹ

```powershell
$offer = npm.cmd --silent run trade -- offer --wallet .local/alice.json --buyer $bob --file examples/message.txt --digest $digest --price 0.1 --blocks 30 --secret .local/sale-key.json | ConvertFrom-Json
$id = $offer.id
npm.cmd run trade -- status --id $id
npm.cmd run trade -- fund --wallet .local/bob.json --seller $alice --id $id --digest $digest --price 0.1 --blocks 30
```

Lệnh `fund` của Bob kiểm tra người bán, người mua, digest, giá và thời hạn với điều khoản đã thống nhất. Hợp đồng đã xác minh bằng chứng trước khi chào bán xuất hiện ở trạng thái `Open`. Thời hạn bắt đầu ở block chứa giao dịch `fund`. Alice giữ riêng tệp `.local/sale-key.json` chứa khóa giải mã. Hai bên chỉ chia sẻ địa chỉ ví, điều khoản và ID.

### 3. Alice nhận ETH, Bob tải tệp

```powershell
npm.cmd run trade -- claim --wallet .local/alice.json --secret .local/sale-key.json
npm.cmd run trade -- download --wallet .local/bob.json --id $id --out .local/received.txt
Get-FileHash -Algorithm SHA256 -Path examples/message.txt,.local/received.txt
```

Hai mã SHA-256 ở bước cuối dùng để đối chiếu tệp ở máy lab. Điều kiện `V(m)` trong giao thức vẫn dùng Poseidon. Dùng đường dẫn mới cho khóa và tệp tải về khi làm lần hai. CLI bảo vệ tệp cũ bằng cách từ chối ghi đè.

### 4. Gian lận và quá hạn

- Trước khi Bob ký quỹ, thử dùng đúng lệnh `fund` với `--price 0.2`. CLI từ chối vì sai giá đã thỏa thuận. Sau khi ký quỹ và trước khi Alice nhận ETH, lệnh `download` bị từ chối.
- Tạo một chào bán mới với tên tệp khóa khác, ví dụ `.local/timeout-key.json`, và dùng `--blocks 3` trên cả hai lệnh `offer` và `fund`. Gán lại `$id` theo ID mới. Alice để giao dịch hết hạn. Dùng `status --id $id` đọc `deadlineBlock` và dùng `block` để xem chiều cao hiện tại. Khi chiều cao đạt hoặc vượt hạn, chạy lệnh dưới đây.

```powershell
npm.cmd run trade -- refund --wallet .local/bob.json --id $id
npm.cmd run trade -- status --id $id
```

Kết quả là `Refunded`. Bob nhận lại đủ khoản ký quỹ và tự trả phí gas cho các giao dịch thành công. `balance --wallet .local/bob.json` xem số dư theo wei.

## Kịch bản kiểm thử tự động

Chạy `npm.cmd test` sau `setup`. Bộ kiểm thử dùng ví được tạo riêng, bằng chứng Groth16 thật, HTTP và bytecode Solidity chạy trong EVM.

| Kịch bản | Kiểm tra chính |
| --- | --- |
| Dữ liệu hoặc bằng chứng sai | Tệp sai digest, quá 992 byte, sửa bản mã hoặc digest đã chứng minh, đổi địa chỉ người mua hay trình bằng chứng từ ví khác đều bị từ chối. |
| Ký quỹ và truy cập trước thanh toán | Từ chối sai người mua, sai giá, lấy khóa trước thanh toán, nhận tiền khi chưa ký quỹ, hoàn tiền sớm và yêu cầu JSON-RPC đọc block đang chờ. |
| Thành công và chống trả hai lần | Từ chối khóa sai và người nhận tiền sai vai trò. Kiểm tra Alice nhận đúng khoản giá sau phí, Bob tải đủ 992 byte nhị phân, ví thứ ba không tải được, và các giao dịch lặp bị từ chối. |
| Hết hạn và khôi phục | Khởi động lại node giữ nguyên ký quỹ. Chặn lệnh làm lộ khóa khi block kế tiếp đã hết hạn. Sau hạn chỉ Bob được hoàn tiền. Kiểm tra số dư, trạng thái cuối và khóa vẫn kín. |

## Mã nguồn và phạm vi triển khai

- `circuits/file-sale.circom` định nghĩa cách kiểm tra tệp, bản mã và cam kết khóa.
- `contracts/FileEscrow.sol` quản lý chào bán, ký quỹ, thanh toán và hoàn tiền.
- `src/` chứa ví CLI, mã hóa, node và cổng giao dịch. `test/trade.test.mjs` chứa các kịch bản tích hợp.
- [Thiết kế Lab 2.5](docs/thiet-ke-lab.md) giải thích giao thức, lý do thiết kế, kịch bản kiểm thử, ưu nhược điểm và hướng mở rộng.
- [Giải thích mã nguồn](docs/giai-thich-ma-nguon.md) theo dõi luồng từ CLI, mạch Circom và hợp đồng đến cổng giao dịch.

Node EVM nằm trong tiến trình của cổng giao dịch. API chỉ đưa ra trạng thái đã ghi block. Nó mô phỏng lệnh nhận tiền và kiểm tra block kế tiếp trước khi đưa giao dịch có khóa vào EVM. API tải tệp chỉ trả khóa cho chữ ký của Bob sau trạng thái `Paid`. Cơ chế này dựa trên node và cổng giao dịch trung thực, kết nối riêng, khóa phía người dùng được giữ kín, và ít nhất một đóng góp thiết lập Groth16 giữ bí mật. Ví demo và tệp khóa để dạng JSON cục bộ trong `.local`. Khi mô phỏng hai vai trò trên một máy, tách quyền đọc các tệp riêng nếu hai người dùng thật cùng truy cập.

Người có quyền đọc trực tiếp dữ liệu chuỗi riêng nhìn thấy khóa sau thanh toán. Bob có thể sao chép tệp sau khi nhận. Digest công khai cũng cho phép đoán các tệp có nội dung dễ đoán. Triển khai dùng đúng API riêng này để bảo vệ khóa trước thanh toán. Khi gửi `claim` lên mempool công khai, người đọc giao dịch chờ có thể thấy khóa trước khi giao dịch thành công.
