//! Atomic static folder exports in the same manifest/resource format as Python.
use crate::session::Session;
use cavitas_core::{Error, FrameSource, Result};
use cavitas_io::identity::file_digest;
use serde_json::json;
use std::{
    collections::BTreeMap,
    fs,
    io::{BufWriter, Write},
    path::Path,
};

pub fn folder(session: &Session, destination: &Path, player: &[u8]) -> Result<()> {
    if destination.exists() {
        return Err(Error::Refused(format!("{} already exists; choose a new export folder", destination.display())));
    }
    let parent = destination.parent().unwrap_or(Path::new("."));
    let name = destination
        .file_name()
        .ok_or_else(|| Error::Refused("export destination has no folder name; choose a new folder".into()))?;
    let stage = parent.join(format!(".{}-{}", name.to_string_lossy(), std::process::id()));
    fs::create_dir(&stage)?;
    let result = (|| {
        fs::write(stage.join("index.html"), player)?;
        let mut resources = BTreeMap::new();
        let mut total = player.len();
        let mut write = |path: String| -> Result<()> {
            let bytes = session.resource(&path)?;
            let target = stage.join(&path);
            if let Some(p) = target.parent() {
                fs::create_dir_all(p)?;
            }
            fs::write(target, &bytes)?;
            total += bytes.len();
            resources.insert(path, json!({"bytes":bytes.len(),"sha256":file_digest(&bytes)}));
            Ok(())
        };
        if !session.variable_cell {
            write("document.json".into())?;
        }
        for path in session.pages.resources.keys() {
            write(path.clone())?;
        }
        if let Some(s) = &session.stream {
            let frames = s.source.frames();
            for group in 0..s.layout.groups.len() {
                for chunk in 0..frames.div_ceil(s.layout.chunk) {
                    write(format!("chunk/{chunk}/{group}"))?;
                }
                for frame in 0..frames {
                    write(format!("frame/{frame}/{group}"))?;
                }
            }
            for block in 0..frames.div_ceil(64) {
                write(format!("gaps/{block}/0"))?;
            }
            let levels = (frames as f64 / 64.0).max(1.0).log2().ceil() as usize;
            for level in 0..=levels {
                for block in 0..frames.div_ceil(64 * (1 << level)) {
                    write(format!("shifts/{level}/{block}"))?;
                }
            }
            if s.source.sites() >= cavitas_store::layout::WHOLE_FROM_SITES {
                for frame in 0..frames {
                    write(format!("whole/{frame}/0"))?;
                }
                for block in 0..frames.div_ceil(64) {
                    write(format!("boxes/{block}/0"))?;
                }
            }
        }
        if session.variable_cell {
            let path = stage.join("document.json");
            write_changing(session, &path)?;
            let (sha256, bytes) = cavitas_io::identity::stream_digest(&path)?;
            total += bytes as usize;
            resources.insert("document.json".into(), json!({"bytes":bytes,"sha256":sha256}));
        }
        let manifest = json!({"format":"cavitas-static/1","cavitasVersion":"0.2.0","playerSha256":file_digest(player),"kind":if session.stream.is_some(){"streamed-run"}else{"scene"},"frameCount":session.input.frames(),"totalBytes":total,"resources":resources});
        fs::write(stage.join("manifest.json"), serde_json::to_vec_pretty(&manifest).unwrap())?;
        fs::rename(&stage, destination)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(stage);
    }
    result
}

fn write_changing(session: &Session, path: &Path) -> Result<()> {
    let count = session.input.frames();
    let mut out = BufWriter::new(fs::File::create(path)?);
    let encode = |out: &mut BufWriter<fs::File>, value: &serde_json::Value| {
        serde_json::to_writer(out, value).map_err(|e| {
            Error::Refused(format!("could not write changing-cell document: {e}; choose a writable export folder"))
        })
    };
    out.write_all(b"{\"scene\":")?;
    encode(&mut out, &session.complete_document()?)?;
    out.write_all(
        b",\"selection\":{\"query\":\"Trajectory\",\"of\":null,\"value\":\"frame\",\"sort\":null,\"items\":[",
    )?;
    for frame in 0..count {
        if frame > 0 {
            out.write_all(b",")?;
        }
        encode(&mut out, &json!({"name":format!("Frame {frame}"),"formula":"","values":{"frame":frame}}))?;
    }
    out.write_all(b"],\"documents\":[")?;
    for frame in 0..count {
        if frame > 0 {
            out.write_all(b",")?;
        }
        let mut document = session.frame_document(frame, 1)?;
        document["selectionIndex"] = json!(frame);
        if frame > 0 && session.input.cell_at(frame)? != session.input.cell_at(frame - 1)? {
            document["selectionCut"] = json!("The lattice changes at this frame");
        }
        encode(&mut out, &document)?;
    }
    out.write_all(b"]}}")?;
    out.flush()?;
    out.get_ref().sync_all()?;
    Ok(())
}
