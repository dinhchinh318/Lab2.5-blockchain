pragma circom 2.1.6;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";

template FileSale() {
    signal input seller;
    signal input buyer;
    signal input nonce;
    signal input length;
    signal input digest;
    signal input keyHash;
    signal input ciphertext[32];
    signal input key;
    signal input words[32];

    // Each word holds 31 bytes in little-endian order.
    component bits[32];
    component endAt[993];
    signal padding[993];
    for (var i = 0; i <= 992; i++) {
        endAt[i] = IsEqual();
        endAt[i].in[0] <== length;
        endAt[i].in[1] <== i;
        if (i == 0) {
            padding[i] <== endAt[i].out;
        } else {
            padding[i] <== padding[i - 1] + endAt[i].out;
        }
    }
    padding[992] === 1;
    for (var i = 0; i < 32; i++) {
        bits[i] = Num2Bits(248);
        bits[i].in <== words[i];
        for (var j = 0; j < 31; j++) {
            var byteValue = 0;
            for (var b = 0; b < 8; b++) {
                byteValue += bits[i].out[8 * j + b] * (1 << b);
            }
            byteValue * padding[31 * i + j] === 0;
        }
    }

    component left = Poseidon(16);
    component right = Poseidon(16);
    for (var i = 0; i < 16; i++) {
        left.inputs[i] <== words[i];
        right.inputs[i] <== words[i + 16];
    }
    component fileHash = Poseidon(3);
    fileHash.inputs[0] <== length;
    fileHash.inputs[1] <== left.out;
    fileHash.inputs[2] <== right.out;
    fileHash.out === digest;

    component commitment = Poseidon(1);
    commitment.inputs[0] <== key;
    commitment.out === keyHash;
    component context = Poseidon(3);
    context.inputs[0] <== seller;
    context.inputs[1] <== buyer;
    context.inputs[2] <== nonce;
    component mask[32];
    for (var i = 0; i < 32; i++) {
        mask[i] = Poseidon(3);
        mask[i].inputs[0] <== key;
        mask[i].inputs[1] <== context.out;
        mask[i].inputs[2] <== i;
        ciphertext[i] === words[i] + mask[i].out;
    }
}

component main {public [seller, buyer, nonce, length, digest, keyHash, ciphertext]} = FileSale();
