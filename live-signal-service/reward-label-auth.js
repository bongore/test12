const { createPublicClient, fallback, http, parseAbi } = require("viem");

const QUIZ = "0xc1a6b3ac824ed0d335573458a03ceabaafd849bf";
const CLASSROOM = "0x5238ed9e33698c9c3c984902c018ec9c54ad8085";
const rpc = createPublicClient({ transport: fallback([
    http("https://polygon-amoy-bor-rpc.publicnode.com", { timeout: 10000, retryCount: 0 }),
    http("https://polygon-amoy.drpc.org", { timeout: 10000, retryCount: 0 }),
]) });

async function isTeacher(address) {
    let readSucceeded = false;
    for (const contract of [CLASSROOM, QUIZ]) {
        for (const withAddress of [true, false]) {
            try {
                const result = await rpc.readContract({ address: contract, account: address,
                    abi: parseAbi([`function _isTeacher(${withAddress ? "address user" : ""}) view returns (bool)`]),
                    functionName: "_isTeacher", args: withAddress ? [address] : [] });
                readSucceeded = true;
                if (result === true) return true;
            } catch (_) { /* Some classroom versions expose only one overload. */ }
        }
    }
    if (!readSucceeded) throw Object.assign(new Error("teacher_check_unavailable"), { status: 503 });
    return false;
}


module.exports = { isTeacher };
