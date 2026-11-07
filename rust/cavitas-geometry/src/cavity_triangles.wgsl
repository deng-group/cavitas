// Integer three-cliques only: all floating-point geometry stays in f64 on CPU.
struct Params { base: u32, end: u32, emit: u32, stride: u32 }
@group(0) @binding(0) var<storage, read> heads: array<u32>;
@group(0) @binding(1) var<storage, read> adjacent: array<u32>;
@group(0) @binding(2) var<storage, read> starts: array<u32>;
@group(0) @binding(3) var<storage, read_write> output: array<u32>;
@group(0) @binding(4) var<uniform> params: Params;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let a = params.base + id.x + id.y * params.stride;
    if a >= params.end { return; }
    var count = 0u;
    for (var at = heads[a]; at < heads[a + 1u]; at++) {
        let b = adjacent[at];
        var i = at + 1u;
        var j = heads[b];
        while i < heads[a + 1u] && j < heads[b + 1u] {
            let left = adjacent[i];
            let right = adjacent[j];
            if left < right { i++; }
            else if left > right { j++; }
            else {
                if params.emit != 0u {
                    let out = 3u * (starts[a] - starts[params.base] + count);
                    output[out] = a;
                    output[out + 1u] = b;
                    output[out + 2u] = left;
                }
                count++;
                i++;
                j++;
            }
        }
    }
    if params.emit == 0u { output[a - params.base] = count; }
}
