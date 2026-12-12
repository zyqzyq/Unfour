use super::super::{replace_existing, wide_path};
use super::{backup_path, check_snapshot, problem};
use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::os::windows::{
    fs::OpenOptionsExt,
    io::{AsRawHandle, FromRawHandle},
};
use std::path::Path;
use std::ptr::null_mut;
use tempfile::{Builder, NamedTempFile};
use unfour_core::AppResult;
use windows_sys::Win32::{
    Foundation::{
        LocalFree, ERROR_UNABLE_TO_MOVE_REPLACEMENT_2, GENERIC_WRITE, INVALID_HANDLE_VALUE,
    },
    Security::{
        Authorization::{GetSecurityInfo, SE_FILE_OBJECT},
        SetSecurityDescriptorControl, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
        SECURITY_ATTRIBUTES, SE_DACL_PROTECTED,
    },
    Storage::FileSystem::{
        CreateFileW, MoveFileExW, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_DELETE,
        FILE_SHARE_READ,
    },
};

/// GetSecurityInfo and SDDL conversion allocate their returned descriptors with LocalAlloc.
struct SecurityDescriptor(PSECURITY_DESCRIPTOR);

impl Drop for SecurityDescriptor {
    fn drop(&mut self) {
        unsafe {
            LocalFree(self.0);
        }
    }
}

fn file_security(source: &File) -> io::Result<SecurityDescriptor> {
    let mut descriptor = null_mut();
    let read = unsafe {
        GetSecurityInfo(
            source.as_raw_handle(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            null_mut(),
            null_mut(),
            &mut descriptor,
        )
    };
    if read != 0 {
        return Err(io::Error::from_raw_os_error(read as i32));
    }
    Ok(SecurityDescriptor(descriptor))
}

fn create_with_dacl(path: &Path, descriptor: &SecurityDescriptor) -> io::Result<File> {
    let attrs = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descriptor.0,
        bInheritHandle: 0,
    };
    let path = wide_path(path);
    let handle = unsafe {
        CreateFileW(
            path.as_ptr(),
            GENERIC_WRITE,
            0,
            &attrs,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            null_mut(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_handle(handle) })
}

fn stage_replacement(parent: &Path, source: &File, bytes: &[u8]) -> io::Result<NamedTempFile> {
    let descriptor = file_security(source)?;
    // Protect the effective DACL from the moment of creation. A shared
    // directory can have additional inheritable permissions.
    if unsafe { SetSecurityDescriptorControl(descriptor.0, SE_DACL_PROTECTED, SE_DACL_PROTECTED) }
        == 0
    {
        return Err(io::Error::last_os_error());
    }
    let mut staged = Builder::new().make_in(parent, |p| create_with_dacl(p, &descriptor))?;
    staged.write_all(bytes)?;
    staged.as_file().sync_all()?;
    Ok(staged)
}

pub(super) fn replace_with_backup(path: &Path, before: &str, after: &str) -> AppResult<()> {
    // Allow renames (including ReplaceFileW) but deny in-place writes while merging.
    let original = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
        .open(path)
        .map_err(|e| problem(path, e))?;
    let staged = stage_replacement(
        path.parent().expect("patch has profile directory"),
        &original,
        after.as_bytes(),
    )
    .map_err(|e| problem(path, e))?
    .into_temp_path();
    let backup = backup_path(path);
    check_snapshot(path, before)?;
    if let Err(error) = replace_existing(&staged, path, Some(&backup)) {
        // On this documented partial failure the original has already moved
        // to .bak. Restore its name without overwriting a concurrent creation.
        if error.raw_os_error() == Some(ERROR_UNABLE_TO_MOVE_REPLACEMENT_2 as i32) {
            let restored =
                unsafe { MoveFileExW(wide_path(&backup).as_ptr(), wide_path(path).as_ptr(), 0) };
            if restored == 0 {
                return Err(problem(
                    path,
                    format!("{error}; original saved at {}", backup.display()),
                ));
            }
        }
        return Err(problem(path, error));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;
    use windows_sys::Win32::Security::Authorization::{
        ConvertSecurityDescriptorToStringSecurityDescriptorW,
        ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
    };

    fn dacl(path: &Path) -> String {
        let descriptor = file_security(&File::open(path).unwrap()).unwrap();
        let mut text = null_mut();
        let mut len = 0;
        unsafe {
            assert_ne!(
                ConvertSecurityDescriptorToStringSecurityDescriptorW(
                    descriptor.0,
                    SDDL_REVISION_1,
                    DACL_SECURITY_INFORMATION,
                    &mut text,
                    &mut len
                ),
                0
            );
            let result = String::from_utf16_lossy(std::slice::from_raw_parts(text, len as usize));
            LocalFree(text.cast());
            // ReplaceFileW may mark a DACL as having completed
            // auto-inheritance processing (AI). This is bookkeeping. Compare
            // the protection flag and every ACE, including its inheritance flags.
            result
                .trim_end_matches('\0')
                .replacen("D:PAI(", "D:P(", 1)
                .replacen("D:AI(", "D:(", 1)
        }
    }

    fn create_private_fixture(path: &Path, sibling: &Path) {
        let inherited = dacl(sibling);
        // Preserve the test runner's own access and add an explicit deny for
        // the built-in Guests group, distinct from the directory's default.
        // Convert the file's inherited ACEs to explicit permissions, as when
        // disabling ACL inheritance and retaining the existing permissions.
        let aces = inherited[inherited.find('(').unwrap()..].replace(";ID;", ";;");
        let sddl: Vec<u16> = format!("D:PAI(D;;FR;;;BG){aces}")
            .encode_utf16()
            .chain([0])
            .collect();
        let mut descriptor = null_mut();
        assert_ne!(
            unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    sddl.as_ptr(),
                    SDDL_REVISION_1,
                    &mut descriptor,
                    null_mut(),
                )
            },
            0
        );
        let mut file = create_with_dacl(path, &SecurityDescriptor(descriptor)).unwrap();
        file.write_all(b"# original\n").unwrap();
    }

    #[test]
    fn protected_patch_acl_applies_to_staging_replacement_and_backup() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("patch.yml");
        let backup = backup_path(&path);
        fs::write(&backup, "# previous backup\n").unwrap();
        create_private_fixture(&path, &backup);
        let expected = dacl(&path);
        assert_ne!(expected, dacl(&backup));

        let staged = stage_replacement(temp.path(), &File::open(&path).unwrap(), b"private")
            .unwrap()
            .into_temp_path();
        assert_eq!(dacl(&staged), expected);
        drop(staged);

        replace_with_backup(&path, "# original\n", "# updated\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "# updated\n");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "# original\n");
        assert_eq!(dacl(&path), expected);
        assert_eq!(dacl(&backup), expected);
    }

    #[test]
    fn locked_destination_is_never_removed_on_replace_failure() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("patch.yml");
        fs::write(&path, "# original\n").unwrap();
        let _locked = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&path)
            .unwrap();
        assert!(replace_with_backup(&path, "# original\n", "# updated\n").is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "# original\n");
    }

    #[test]
    fn an_inheriting_patch_keeps_its_parent_permissions() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("patch.yml");
        fs::write(&path, "# inherited\n").unwrap();
        let expected = dacl(&path);
        replace_with_backup(&path, "# inherited\n", "# updated\n").unwrap();
        assert_eq!(dacl(&path), expected);
        assert_eq!(dacl(&backup_path(&path)), expected);
    }
}
