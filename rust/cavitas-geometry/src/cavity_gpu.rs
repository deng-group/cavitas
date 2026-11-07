//! Portable integer graph intersections. No approximate GPU arithmetic enters the cavity geometry.

use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;

use wgpu::util::DeviceExt;

struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::ComputePipeline,
    name: String,
    software: bool,
}

static GPU: OnceLock<Result<Mutex<Gpu>, String>> = OnceLock::new();

impl Gpu {
    fn new() -> Result<Self, String> {
        let mut descriptor = wgpu::InstanceDescriptor::new_without_display_handle();
        descriptor.backends = wgpu::Backends::VULKAN | wgpu::Backends::METAL;
        let instance = wgpu::Instance::new(descriptor);
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions::default()))
            .map_err(|e| e.to_string())?;
        let info = adapter.get_info();
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("cavity integer geometry"),
            ..Default::default()
        })).map_err(|e| e.to_string())?;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("cavity triangle intersections"),
            source: wgpu::ShaderSource::Wgsl(include_str!("cavity_triangles.wgsl").into()),
        });
        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("cavity triangle intersections"), layout: None, module: &shader,
            entry_point: Some("main"), compilation_options: Default::default(), cache: None,
        });
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(error.to_string());
        }
        Ok(Self { device, queue, pipeline, name: format!("{} ({:?})", info.name, info.backend),
                  software: info.device_type == wgpu::DeviceType::Cpu })
    }

    fn buffer(&self, values: &[u32], usage: wgpu::BufferUsages) -> wgpu::Buffer {
        self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("cavity columns"), contents: bytemuck::cast_slice(values), usage,
        })
    }

    fn dispatch(&self, graph: [&wgpu::Buffer; 3], base: usize, end: usize, emit: bool,
                words: usize) -> Result<Vec<u32>, String> {
        if words == 0 { return Ok(Vec::new()); }
        let bytes = (words * 4) as u64;
        let limit = self.device.limits().max_storage_buffer_binding_size as u64;
        if bytes > limit { return Err("GPU output exceeds storage binding limit".into()); }
        let output = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("cavity output"), size: bytes,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false,
        });
        let readback = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("cavity readback"), size: bytes,
            usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false,
        });
        let groups = (end - base).div_ceil(64) as u32;
        let x = groups.min(self.device.limits().max_compute_workgroups_per_dimension);
        let params = self.buffer(&[base as u32, end as u32, u32::from(emit), x * 64], wgpu::BufferUsages::UNIFORM);
        let buffers = [graph[0], graph[1], graph[2], &output, &params];
        let entries: Vec<_> = buffers.iter().enumerate().map(|(binding, b)| wgpu::BindGroupEntry {
            binding: binding as u32, resource: b.as_entire_binding(),
        }).collect();
        let bind = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("cavity columns"), layout: &self.pipeline.get_bind_group_layout(0), entries: &entries,
        });
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &bind, &[]);
            pass.dispatch_workgroups(x, groups.div_ceil(x), 1);
        }
        encoder.copy_buffer_to_buffer(&output, 0, &readback, 0, bytes);
        self.queue.submit([encoder.finish()]);
        let (send, receive) = mpsc::channel();
        readback.map_async(wgpu::MapMode::Read, .., move |result| { let _ = send.send(result); });
        self.device.poll(wgpu::PollType::Wait { submission_index: None, timeout: Some(Duration::from_secs(60)) })
            .map_err(|e| e.to_string())?;
        receive.recv_timeout(Duration::from_secs(1)).map_err(|e| e.to_string())?
            .map_err(|e| e.to_string())?;
        let mapped = readback.get_mapped_range(..).map_err(|e| e.to_string())?;
        let values = bytemuck::cast_slice::<u8, u32>(&mapped).to_vec();
        drop(mapped);
        readback.unmap();
        Ok(values)
    }

    fn triangles(&self, neighbours: &[Vec<usize>]) -> Result<Vec<[i64; 3]>, String> {
        let mut heads = vec![0u32];
        let mut adjacent = Vec::new();
        for row in neighbours {
            for &v in row { adjacent.push(u32::try_from(v).map_err(|e| e.to_string())?); }
            heads.push(u32::try_from(adjacent.len()).map_err(|e| e.to_string())?);
        }
        let n = neighbours.len();
        if n == 0 || adjacent.is_empty() { return Ok(Vec::new()); }
        let limit = self.device.limits().max_storage_buffer_binding_size as usize;
        if (n + 1) * 4 > limit || adjacent.len() * 4 > limit {
            return Err("GPU graph exceeds storage binding limit".into());
        }
        let row_buffer = self.buffer(&heads, wgpu::BufferUsages::STORAGE);
        let adjacency = self.buffer(&adjacent, wgpu::BufferUsages::STORAGE);
        let dummy = self.buffer(&[0], wgpu::BufferUsages::STORAGE);
        let counts = self.dispatch([&row_buffer, &adjacency, &dummy], 0, n, false, n)?;
        let mut starts = vec![0u32];
        for count in counts {
            let last = starts.last().copied().unwrap_or(0);
            starts.push(last.checked_add(count).ok_or("GPU triangle count overflows u32")?);
        }
        let offsets = self.buffer(&starts, wgpu::BufferUsages::STORAGE);
        let mut result = Vec::new();
        let mut base = 0;
        let max_triangles = (limit.min(64 * 1024 * 1024) / 12) as u32;
        while base < n {
            let mut end = base + 1;
            while end < n && starts[end + 1] - starts[base] <= max_triangles { end += 1; }
            let count = (starts[end] - starts[base]) as usize;
            if count > max_triangles as usize { return Err("one GPU row exceeds output limit".into()); }
            let flat = self.dispatch([&row_buffer, &adjacency, &offsets], base, end, true, 3 * count)?;
            result.extend(flat.chunks_exact(3).map(|r| [i64::from(r[0]), i64::from(r[1]), i64::from(r[2])]));
            base = end;
        }
        Ok(result)
    }
}

/// Try portable GPU triangle enumeration, with the adapter/reason carried back to Python diagnostics.
pub(crate) fn triangles(neighbours: &[Vec<usize>], forced: bool) -> Result<(Vec<[i64; 3]>, String), String> {
    let gpu = GPU.get_or_init(|| Gpu::new().map(Mutex::new)).as_ref().map_err(Clone::clone)?;
    let gpu = gpu.lock().map_err(|e| e.to_string())?;
    if gpu.software && !forced { return Err(format!("software adapter {}: using CPU", gpu.name)); }
    let scope = gpu.device.push_error_scope(wgpu::ErrorFilter::Validation);
    let result = gpu.triangles(neighbours);
    if let Some(error) = pollster::block_on(scope.pop()) { return Err(error.to_string()); }
    result.map(|rows| (rows, gpu.name.clone()))
}
