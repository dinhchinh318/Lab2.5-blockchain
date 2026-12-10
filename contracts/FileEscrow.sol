// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IFileVerifier {
    function verifyProof(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256[38] calldata publicInputs
    ) external view returns (bool);
}

interface IKeyHash {
    function poseidon(uint256[1] calldata input) external pure returns (uint256);
}

contract FileEscrow {
    uint256 public constant FIELD =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    enum State { Missing, Open, Funded, Paid, Refunded }

    struct Terms {
        address buyer;
        uint128 nonce;
        uint16 length;
        uint256 digest;
        uint256 keyHash;
        uint256 price;
        uint32 deliveryBlocks;
    }

    struct Proof {
        uint256[2] a;
        uint256[2][2] b;
        uint256[2] c;
    }

    struct Offer {
        address seller;
        Terms terms;
        State state;
        uint256 deadlineBlock;
        uint256 key;
        uint256[32] ciphertext;
    }

    error InvalidTerms();
    error InvalidProof();
    error DuplicateOffer();
    error Unauthorized();
    error InvalidState();
    error WrongAmount();
    error ClaimExpired();
    error RefundTooEarly();
    error InvalidKey();
    error TransferFailed();

    event Offered(bytes32 indexed id, address indexed seller, address indexed buyer);
    event Funded(bytes32 indexed id, uint256 deadlineBlock);
    event Paid(bytes32 indexed id);
    event Refunded(bytes32 indexed id);

    IFileVerifier public immutable verifier;
    IKeyHash public immutable keyHasher;
    mapping(bytes32 => Offer) private offers;

    constructor(IFileVerifier fileVerifier, IKeyHash poseidon) {
        verifier = fileVerifier;
        keyHasher = poseidon;
    }

    function getOffer(bytes32 id) external view returns (Offer memory) {
        return offers[id];
    }

    function createOffer(
        Terms calldata terms,
        uint256[32] calldata ciphertext,
        Proof calldata proof
    ) external returns (bytes32 id) {
        if (
            terms.buyer == address(0) || terms.buyer == msg.sender || terms.length > 992 ||
            terms.price == 0 || terms.deliveryBlocks < 3 || terms.deliveryBlocks > 100_000
        ) revert InvalidTerms();

        id = keccak256(abi.encode(msg.sender, terms.buyer, terms.nonce));
        Offer storage offer = offers[id];
        if (offer.state != State.Missing) revert DuplicateOffer();

        uint256[38] memory inputs;
        inputs[0] = uint160(msg.sender);
        inputs[1] = uint160(terms.buyer);
        inputs[2] = terms.nonce;
        inputs[3] = terms.length;
        inputs[4] = terms.digest;
        inputs[5] = terms.keyHash;
        for (uint256 i = 0; i < 32; i++) {
            inputs[6 + i] = ciphertext[i];
        }
        if (!verifier.verifyProof(proof.a, proof.b, proof.c, inputs)) revert InvalidProof();

        offer.seller = msg.sender;
        offer.terms = terms;
        offer.ciphertext = ciphertext;
        offer.state = State.Open;
        emit Offered(id, msg.sender, terms.buyer);
    }

    function fund(bytes32 id) external payable {
        Offer storage offer = offers[id];
        if (offer.state != State.Open) revert InvalidState();
        if (msg.sender != offer.terms.buyer) revert Unauthorized();
        if (msg.value != offer.terms.price) revert WrongAmount();

        offer.state = State.Funded;
        offer.deadlineBlock = block.number + offer.terms.deliveryBlocks;
        emit Funded(id, offer.deadlineBlock);
    }

    function claim(bytes32 id, uint256 key) external {
        Offer storage offer = offers[id];
        if (offer.state != State.Funded) revert InvalidState();
        if (msg.sender != offer.seller) revert Unauthorized();
        if (block.number >= offer.deadlineBlock) revert ClaimExpired();
        if (key == 0 || key >= FIELD || keyHasher.poseidon([key]) != offer.terms.keyHash) revert InvalidKey();

        offer.state = State.Paid;
        offer.key = key;
        (bool sent, ) = payable(offer.seller).call{value: offer.terms.price}("");
        if (!sent) revert TransferFailed();
        emit Paid(id);
    }

    function refund(bytes32 id) external {
        Offer storage offer = offers[id];
        if (offer.state != State.Funded) revert InvalidState();
        if (msg.sender != offer.terms.buyer) revert Unauthorized();
        if (block.number < offer.deadlineBlock) revert RefundTooEarly();

        offer.state = State.Refunded;
        (bool sent, ) = payable(offer.terms.buyer).call{value: offer.terms.price}("");
        if (!sent) revert TransferFailed();
        emit Refunded(id);
    }
}
