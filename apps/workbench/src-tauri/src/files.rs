use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;
use tauri::ipc::{InvokeBody, Request};
use tempfile::NamedTempFile;

/// Write alongside the destination so persist does not cross volumes.
/// A failed write, read-back or rename drops only the temporary file.
fn replace(
    path: &Path,
    bytes: &[u8],
    verify: impl FnOnce(&mut std::fs::File) -> io::Result<()>,
) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut file = NamedTempFile::new_in(parent)?;
    file.write_all(bytes)?;
    file.as_file_mut().sync_all()?;
    file.seek(SeekFrom::Start(0))?;
    verify(file.as_file_mut())?;
    file.persist(path)?;
    Ok(())
}

fn checked_save(path: &Path, bytes: &[u8]) -> io::Result<()> {
    replace(path, bytes, |file| {
        let mut buffer = [0_u8; 32 * 1024];
        if file.metadata()?.len() != bytes.len() as u64 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        for chunk in bytes.chunks(buffer.len()) {
            let target = &mut buffer[..chunk.len()];
            file.read_exact(target)?;
            if target != chunk {
                return Err(io::ErrorKind::InvalidData.into());
            }
        }
        Ok(())
    })
}

/// No command accepts a path from the webview. The OS dialog is the authority
/// for selecting a destination. Raw IPC avoids base64 and large JSON byte lists.
#[tauri::command]
pub async fn save_document(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<bool, &'static str> {
    let kind = request
        .headers()
        .get("x-eml-kind")
        .and_then(|value| value.to_str().ok());
    let (file_name, ext) = match kind {
        Some("project") => ("电机学实验", "emlab"),
        Some("machine") => ("教学设备包", "json"),
        Some("data") => ("实验复算数据", "json"),
        Some("table") => ("实验记录", "csv"),
        Some("samples") => ("磁场路径采样", "csv"),
        Some("field") => ("独立静磁场", "json"),
        _ => return Err("IO-01 文件类型不受支持。"),
    };
    let InvokeBody::Raw(data) = request.body() else {
        return Err("IO-02 文件内容不是二进制数据。");
    };
    if data.is_empty() || data.len() > 512 * 1024 * 1024 {
        return Err("IO-03 文件内容为空或超出 512 MiB，请减少场扫描帧数后重试。");
    }
    let dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("另存为")
        .add_filter(file_name, &[ext])
        .set_file_name(format!("EasyMotorLab-{file_name}.{ext}"));
    let Some(file) = dialog.save_file().await else {
        return Ok(false);
    };
    let path = file.path();
    if !path
        .extension()
        .is_some_and(|value| value.eq_ignore_ascii_case(ext))
    {
        return Err("IO-04 请保留指定的文件扩展名，再次保存。");
    }
    checked_save(path, data).map_err(|error| match error.kind() {
        io::ErrorKind::PermissionDenied => {
            "IO-05 没有写入权限。请关闭占用文件的应用或另选可写目录。"
        }
        io::ErrorKind::StorageFull => "IO-06 磁盘空间不足。请另选目录或腾出空间后重试。",
        _ => "IO-07 文件写入或校验失败，原文件未替换。请选择其他本地目录重试。",
    })?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn old_project_survives_interrupted_replacement_and_retries() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("电机 12.emlab");
        fs::write(&path, b"session A").unwrap();
        let failed = replace(&path, b"session B", |_| Err(std::io::Error::other("IO")));
        assert!(failed.is_err());
        assert_eq!(fs::read(&path).unwrap(), b"session A");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        replace(&path, b"session B", |_| Ok(())).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"session B");
    }
    #[test]
    fn checked_save_round_trips_many_blocks_and_refuses_an_invalid_parent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("空载.jsOn");
        let bytes = vec![62u8; 97_583];
        checked_save(&path, &bytes).unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert!(checked_save(&path.join("没有目录"), b"abc").is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
}
