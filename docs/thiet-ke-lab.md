# Thiết kế Lab 2.5 – Mua bán tệp số bằng ETH

Alice bán cho Bob một tệp nhị phân từ **0 đến 992 byte**. Bob biết trước digest mong muốn và chỉ ký quỹ sau khi hợp đồng đã kiểm tra bằng chứng rằng bản mã giải ra tệp có digest đó. Alice mở khóa để nhận ETH. Nếu Alice bỏ cuộc hoặc để quá hạn, Bob tự gọi hợp đồng để lấy lại khoản ký quỹ. Bản lab chạy trên Ethereum cục bộ bằng Ganache, dùng ETH thử nghiệm và một cổng giao dịch riêng.

## 1. Bài toán và lý do chọn thiết kế

Đề yêu cầu một cơ chế trao đổi công bằng giữa hai bên có thể hành xử gian lận. Việc gửi tệp trước đặt Alice vào thế phải tin Bob sẽ trả tiền. Việc chuyển ETH trước đặt Bob vào thế phải tin Alice sẽ giao đúng tệp. Hợp đồng ký quỹ giữ tiền trong thời gian chờ giao hàng và chỉ cho phép hai kết quả cuối là trả tiền Alice hoặc hoàn tiền Bob.

Ký quỹ với cam kết khóa giải mã giải quyết được việc kiểm tra **khóa**. Chẳng hạn, hợp đồng có thể kiểm tra khóa được mở có băm ra giá trị đã công bố. Tuy nhiên, phép so sánh đó chưa cho biết bản mã giải ra **tệp mà Bob đặt mua**. Lab dùng bằng chứng không tiết lộ Groth16 để ràng buộc đồng thời bản mã, khóa và digest tệp trước khi Bob khóa ETH. Alice giữ kín tệp và khóa trong khi hợp đồng vẫn kiểm tra được mối quan hệ này. [Bài báo Groth16](https://discovery.ucl.ac.uk/id/eprint/1501201/)

| Thành phần | Vai trò và lý do |
| --- | --- |
| CLI của Alice | Giữ tệp gốc và khóa giải mã trên máy Alice. Tạo bản mã và bằng chứng ngoài chuỗi để hợp đồng chỉ cần xác minh. |
| CLI của Bob | Đối chiếu điều khoản đã thống nhất, ký giao dịch gửi ETH và tự kiểm tra tệp tải về. Bob phải có digest từ một nguồn mà mình tin cậy. |
| Hợp đồng `FileEscrow` | Duy trì trạng thái, tiền và deadline theo block. Ethereum cho phép ghi khóa và chuyển tiền trong cùng một giao dịch nguyên tử. |
| Ganache và cổng HTTP riêng | Mô phỏng EVM thật trên máy lab. Cổng kiểm tra lệnh chứa khóa trước khi ghi block và kiểm soát quyền đọc khóa sau thanh toán. |

## 2. Điều kiện hợp lệ V(m) và bằng chứng

### Digest của tệp

Lab chọn `V(m) = 1` khi `D(m) = d`, với `d` là digest Bob đã thỏa thuận. `D` dùng Poseidon vì hàm này tính trực tiếp trên các phần tử trường hữu hạn và phù hợp với mạch số học của Circom. SHA-256 trong đề là một ví dụ. Nếu dùng `Get-FileHash -Algorithm SHA256` để kiểm tra demo, kết quả chỉ dùng để đối chiếu tệp ở máy người dùng. [Poseidon tại USENIX Security](https://www.usenix.org/conference/usenixsecurity21/presentation/grassi)

Gọi `L` là độ dài tệp. Hệ thống đệm byte 0 về bên phải đến 992 byte và chia thành 32 từ `w[0]…w[31]`. Mỗi từ có 31 byte theo thứ tự little-endian, nên một từ tối đa 248 bit và biểu diễn được nguyên vẹn trong trường vô hướng BN254. Gọi `H_n` là Poseidon với `n` đầu vào và `p` là số nguyên tố của trường.

```text
L = số byte của m
D(m) = H_3(L, H_16(w[0], …, w[15]), H_16(w[16], …, w[31]))
```

Độ dài tham gia phép băm để phân biệt hai tệp có cùng vùng đệm nhưng khác số byte thực. Ví dụ, tệp `41` và tệp `41 00` có cùng 32 từ sau khi đệm, nhưng đầu vào `L` lần lượt là 1 và 2. Mạch còn buộc mọi byte từ vị trí `L` trở đi bằng 0. Nhờ vậy, digest xác nhận đúng biểu diễn mà Bob sẽ nhận sau khi cắt tệp về `L` byte.

### Mã hóa và phát biểu được chứng minh

Alice sinh khóa ngẫu nhiên `k` khác 0 và một nonce chào bán. Hai địa chỉ và nonce xác định ngữ cảnh `s` của chào bán. Chỉ số `i` tạo mặt nạ riêng cho từng từ.

```text
s    = H_3(địa chỉ Alice, địa chỉ Bob, nonce)
h    = H_1(k)
r[i] = H_3(k, s, i)
c[i] = (w[i] + r[i]) mod p
w[i] = (c[i] - r[i]) mod p
```

Groth16 chứng minh rằng **tồn tại** một khóa `k` và 32 từ bản rõ sao cho độ dài và phần đệm hợp lệ, `D(m) = d`, `H_1(k) = h` và toàn bộ 32 từ bản mã thỏa công thức trên. Bằng chứng đưa ra 38 tín hiệu công khai gồm hai địa chỉ, nonce, độ dài, digest, cam kết khóa và 32 từ bản mã. Khóa và bản rõ là nhân chứng riêng. Khi xác minh, hợp đồng tự lấy địa chỉ người bán từ `msg.sender` để bằng chứng gắn với đúng người gửi. Giá và số block giao hàng nằm trong điều khoản của hợp đồng và được Bob đối chiếu riêng.

Hàm Poseidon một đầu vào dùng cho cam kết và khi mở khóa. Điều khoản đã chứng minh ràng buộc cùng một khóa với bản mã. Vì vậy, hợp đồng vẫn có thể xác nhận tính hợp lệ của khóa trong `claim` bằng một phép băm, sau khi đã kiểm tra bằng chứng ở `createOffer`. Tính đúng đắn của suy luận dựa trên bảo đảm soundness của Groth16, an toàn của thiết lập tham số và khả năng chống va chạm của Poseidon. [Thiết lập Groth16 và Powers of Tau trong snarkjs](https://github.com/iden3/snarkjs)

## 3. Vòng đời, thời hạn và cổng giao dịch

```mermaid
stateDiagram-v2
    [*] --> Open: Alice tạo chào bán có bằng chứng hợp lệ
    Open --> Funded: Bob gửi đúng giá
    Funded --> Paid: Alice mở đúng khóa trước hạn
    Funded --> Refunded: Bob yêu cầu hoàn tiền từ hạn trở đi
    Paid --> [*]
    Refunded --> [*]
```

- **`Open`**. Chào bán có bằng chứng hợp lệ. Hợp đồng đã lưu bản mã, người bán, người mua và điều khoản. Bob chưa ký quỹ.
- **`Funded`**. Bob đã gửi chính xác giá thỏa thuận. Deadline `D` bằng block chứa `fund` cộng số block giao hàng. Việc tính hạn từ `fund` cho Alice đủ cửa sổ giao hàng sau khi tiền thực sự vào hợp đồng.
- **`Paid`**. Tại block `b < D`, đúng ví Alice cung cấp khóa khớp cam kết. Hợp đồng lưu khóa và chuyển tiền trong cùng giao dịch. Nếu chuyển tiền thất bại, EVM hoàn tác cả việc ghi khóa vào trạng thái và việc chuyển trạng thái.
- **`Refunded`**. Tại block `b >= D`, đúng ví Bob yêu cầu hoàn tiền. Bob nhận lại nguyên khoản ký quỹ và chịu phí gas của giao dịch thành công. Hợp đồng cần một giao dịch `refund` để thực hiện hoàn trả.

Ví dụ, nếu `fund` nằm ở block 100 và thời hạn là 8 block, `D = 108`. Block 107 là block cuối Alice có thể nhận tiền. Khi block mới nhất đã là 107, cổng từ chối lệnh `claim` vì block kế tiếp là 108. Ở chiều cao 108 trở đi, cổng chấp nhận yêu cầu hoàn tiền đáp ứng các điều kiện còn lại. Sau `Paid` hoặc `Refunded`, các lệnh chi tiền lặp đều bị từ chối.

### Vì sao kiểm tra trong hợp đồng vẫn cần cổng riêng

Tính nguyên tử của EVM bảo vệ tiền và **trạng thái** hợp đồng. Trên mạng công khai, khóa nằm trong calldata của giao dịch `claim` có thể bị đọc khi giao dịch đang chờ hoặc từ dữ liệu của giao dịch đã ghi block nhưng bị revert. Vì vậy, chỉ kiểm tra `block.number` trong Solidity chưa đủ để giữ kín khóa trước khi Alice nhận tiền. [Vòng đời giao dịch Ethereum](https://ethereum.org/en/developers/docs/transactions/)

Lab đặt Ganache trong cùng tiến trình với cổng HTTP và không mở JSON-RPC thô ra ngoài. Cổng dùng chung một hàng đợi cho lệnh ghi và tạo block. Nó kiểm tra block kế tiếp, mô phỏng giao dịch ở trạng thái đã ghi, rồi mới nộp lệnh hợp lệ cho Ganache ghi ngay. API trạng thái luôn che khóa. API giao tệp chỉ trả khóa khi chào bán đã `Paid` và chữ ký yêu cầu thuộc ví Bob, gắn với đúng mạng, hợp đồng và ID chào bán.

Mô hình tin cậy đặt cổng, node và máy lưu khóa của Alice trong phạm vi cần bảo vệ. Người có quyền đọc dữ liệu chuỗi riêng có thể thấy khóa của một `claim` thành công. Cơ chế tải dành cho Bob là quyền truy cập qua API, còn quyền đọc trực tiếp node là một phần của mô hình vận hành.

## 4. Phân tích yêu cầu và kịch bản kiểm thử

| Yêu cầu | Cơ chế đáp ứng và điều kiện |
| --- | --- |
| Đúng đắn | Với hai bên trung thực, Alice mở đúng khóa trước hạn, nhận đúng khoản giá và Bob dùng khóa đó khôi phục tệp. Bob kiểm tra lại phần đệm và digest trước khi lưu. |
| Bảo mật | Trước `Paid`, Bob chỉ thấy bản mã, digest và bằng chứng. Việc khôi phục tệp từ bản mã dựa vào độ khó đoán mặt nạ khi khóa ngẫu nhiên còn bí mật. Phạm vi này giả định bên vận hành giữ kín các giao dịch chưa ghi block. |
| Công bằng | Proof hợp lệ ràng buộc bản mã với digest và cam kết khóa. CLI Bob còn kiểm tra digest có đúng giá trị đã thỏa thuận. Nếu chính Bob chọn nhầm digest, hệ thống chỉ bảo đảm điều kiện đã đăng ký. |
| Hoàn trả | Khi hợp đồng còn `Funded` tại hoặc sau hạn, Bob có đường hoàn tiền mà không cần Alice ký. Cần node tiếp tục vận hành và nhận giao dịch của Bob. |
| Chống gian lận | Địa chỉ được xác thực qua chữ ký/địa chỉ gửi. Điều khoản, proof, số tiền, khóa, deadline và trạng thái được kiểm tra ở các lớp thích hợp. Trạng thái cuối ngăn việc chi cùng khoản ký quỹ hai lần. |

### Giao dịch thành công

Demo tạo hai ví và bán tệp mẫu với giá 0,1 ETH thử nghiệm. Khi `fund` thành công, số dư Bob giảm bằng giá cộng phí gas và hợp đồng giữ khoản giá. Khi `claim` thành công, số dư Alice tăng bằng giá trừ phí gas. Bob tải được tệp có từng byte trùng tệp gốc. Kiểm thử tích hợp còn thực hiện luồng này với tệp nhị phân đúng giới hạn 992 byte.

### Giao dịch gian lận hoặc sai điều khoản

- **Alice đưa tệp hoặc bằng chứng sai**. CLI Alice từ chối tệp có digest khác giá trị yêu cầu. Các ca kiểm thử đưa bản mã, digest hoặc địa chỉ không khớp proof vào đường dẫn xác minh đều bị từ chối. Chào bán sai chưa thể nhận ký quỹ.
- **Sai ví, sai giá hoặc lấy khóa sớm**. Với chào bán `Open` giá 0,1 ETH, thử lệnh `fund` đầy đủ với giá 0,2 ETH để kiểm tra đối chiếu ở CLI. Kiểm thử tích hợp còn gọi hợp đồng với giá sai, nhận lỗi `WrongAmount`, và xác nhận ví ngoài giao dịch không thể ký quỹ. API từ chối giao khóa trước `Paid` và từ chối ví thứ ba ngay cả sau `Paid`.
- **Khóa sai hoặc lệnh bị lặp**. Lệnh `claim` với khóa sai bị từ chối. Kiểm thử xác nhận các lệnh `fund`, `claim` và `refund` lặp bị chặn theo trạng thái. Chào bán đã `Paid` bị chặn ngay ở bước kiểm tra trạng thái, nên cần một ID mới còn `Open` để trình diễn lỗi sai giá.

### Hết hạn và khởi động lại

Tạo một chào bán riêng, ký quỹ rồi để Alice không gọi `claim`. Kiểm thử dừng rồi mở lại node với cùng thư mục dữ liệu, xác nhận trạng thái `Funded`, hạn và tiền ký quỹ vẫn còn. Ở block sát hạn, cổng từ chối claim mà chiều cao chưa tăng. Sau hạn, Bob gọi `refund` và số dư tăng đúng khoản giá trừ phí gas. Trạng thái là `Refunded` và API tiếp tục giữ kín khóa.

Lệnh `npm.cmd test` đã chạy lại với **5 mục đạt, 0 thất bại**, gồm bốn kiểm thử con và một kiểm thử tổng. Các mục này kiểm tra hành vi triển khai trên EVM cục bộ. Cách chạy tay và chạy demo nằm trong [README](../README.md).

## 5. Ưu điểm, nhược điểm và hướng mở rộng

### Ưu điểm và giới hạn hiện tại

| Lựa chọn | Ưu điểm | Nhược điểm hoặc giả định |
| --- | --- | --- |
| Xác minh Groth16 trước ký quỹ | Bob không cần đưa tệp lên chuỗi hay tin Alice tự báo rằng tệp hợp lệ. | Tạo proof tốn thời gian và cần thông số thiết lập gắn với mạch. Nếu đối thủ nắm được bí mật dùng để tạo bộ tham số, họ có thể làm mất tính soundness của bằng chứng. |
| Lưu bản mã cố định trong hợp đồng | Bob đọc được cùng bản mã đã được xác minh, không cần một dịch vụ lưu tệp riêng. | Hỗ trợ tối đa 992 byte và ghi 32 từ mỗi chào bán. Chi phí ghi chuỗi hạn chế khả năng mở rộng. |
| Cổng và node riêng | Che giao dịch chứa khóa trước thanh toán, dễ lập lại các tình huống sát hạn trong lab. | Phụ thuộc vào tính trung thực, bảo mật và khả năng phục vụ của nhà vận hành. Cơ chế bảo mật này phải được thiết kế lại khi đổi mô hình triển khai. |
| Digest công khai và khóa ngẫu nhiên | Bob kiểm tra được tệp theo điều kiện đã thỏa thuận. | Digest có thể cho phép nhận diện tệp có nội dung dễ đoán. Người đã nhận tệp có thể sao chép nội dung. Mặt nạ Poseidon của lab cần đánh giá mật mã riêng trước khi triển khai thực tế. |

### Mở rộng từng kịch bản

| Hướng mở rộng | Thiết kế cần bổ sung | Tiêu chí kiểm thử |
| --- | --- | --- |
| Thành công với tệp lớn | Chia bản mã thành nhiều khối lưu ngoài chuỗi. Lưu cam kết Merkle trên chuỗi và ràng buộc cả thứ tự, độ dài và cam kết vào proof. Cần cung cấp bản mã để Bob kiểm tra đủ khối trước khi ký quỹ. Merkle root chỉ xác nhận tính toàn vẹn. | Bob tải đủ khối và ghép đúng từng byte. Việc thiếu, thay đổi hoặc đảo khối phải làm bước xác nhận trước ký quỹ thất bại. |
| Bảo mật trước người ngoài trong mạng chia sẻ | Thiết kế cơ chế mở khóa dành riêng cho khóa công khai của Bob. Bằng chứng phải ràng buộc khóa giải mã hợp lệ với dữ liệu dùng để Bob nhận khóa. Cần giữ điều kiện công bố gắn với thanh toán. | Đúng Bob mở được khóa sau khi thanh toán. Ví khác và bản ghi chưa thanh toán không thể dùng luồng giao khóa để lấy tệp. |
| Hết hạn khi có sự cố dịch vụ | Thêm cơ chế theo dõi block, báo Alice trước hạn và cho Bob theo dõi yêu cầu hoàn tiền. Đối với mạng có thể tổ chức lại chuỗi, quy định rõ mức xác nhận và đánh giá lại điểm công bố khóa. | Kiểm tra lệnh đến sát hạn, khởi động lại, yêu cầu hoàn tiền gửi lặp, và trạng thái khi nhà vận hành phục hồi. |
| Kiểm thử thêm trường hợp gian lận | Thêm kiểm thử thử đồng thời hai lệnh ghi và kiểm thử bất biến về tổng khoản ký quỹ đang giữ. Với mạng mới, phân tích lại cách giữ bí mật giao dịch đang chờ trước khi triển khai. | Chỉ một kết quả cuối được ghi cho mỗi ID. Trạng thái, số dư và quyền đọc khóa phải nhất quán sau mỗi lần chạy. |

Phần hiện thực được giải thích theo luồng chương trình trong [tài liệu mã nguồn](giai-thich-ma-nguon.md).
