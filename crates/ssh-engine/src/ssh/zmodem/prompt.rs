//! Conservative recognition for a user-initiated drop. Unrecognized prompts
//! can still start a transfer by running rz explicitly.
#[derive(Default)]
pub(super) struct Prompt {
    line: Vec<u8>,
    escape: Vec<u8>,
    osc: bool,
    osc_escape: bool,
    alternate: bool,
    editing: bool,
    valid: bool,
    bracketed: bool,
}

impl Prompt {
    pub fn invalidate(&mut self) {
        self.line.clear();
        self.valid = false;
    }

    pub fn input(&mut self, data: &[u8]) {
        self.invalidate();
        for &byte in data {
            self.editing = !matches!(byte, b'\r' | b'\n' | 3);
        }
        if data.windows(6).any(|w| w == b"\x1b[200~") {
            self.bracketed = true;
        }
        if data.windows(6).any(|w| w == b"\x1b[201~") {
            self.bracketed = false;
            self.editing = true;
        }
    }

    pub fn ready(&self) -> bool {
        if !self.valid
            || self.editing
            || self.bracketed
            || self.alternate
            || self.osc
            || !self.escape.is_empty()
        {
            return false;
        }
        let Some(line) = self.line.strip_suffix(b" ") else {
            return false;
        };
        let Ok(line) = std::str::from_utf8(line) else {
            return false;
        };
        let Some(prefix) = line.strip_suffix(['$', '#', '%', '❯', '➜', '»']) else {
            return false;
        };
        // Python venv and conda prepend a parenthesized environment name to PS1.
        let prefix = prefix
            .strip_prefix('(')
            .and_then(|rest| rest.split_once(") "))
            .filter(|(env, _)| !env.is_empty() && !env.contains(['(', ')']))
            .map_or(prefix, |(_, rest)| rest);
        if !prefix.contains(char::is_whitespace)
            || (prefix.starts_with('[') && prefix.ends_with(']'))
        {
            return true;
        }
        // macOS zsh uses "%n@%m %1~ %# ". Other prompts put the working
        // directory after the hostname with a colon and space before the sigil.
        let Some(body) = prefix.strip_suffix(' ') else {
            return false;
        };
        let (identity, directory) = body.split_once(' ').unwrap_or((body, ""));
        identity.split_once('@').is_some_and(|(user, host)| {
            !user.is_empty() && !host.is_empty() && !identity.contains(char::is_whitespace)
        }) && !directory.contains(char::is_whitespace)
    }

    pub fn shell_line(&self) -> Option<&[u8]> {
        self.ready().then_some(self.line.as_slice())
    }

    pub fn observe(&mut self, bytes: &[u8]) {
        for &b in bytes {
            if self.osc {
                if b == 7 || (self.osc_escape && b == b'\\') {
                    self.osc = false;
                }
                self.osc_escape = b == 0x1b;
                continue;
            }
            if !self.escape.is_empty() {
                self.escape.push(b);
                if self.escape == b"\x1b]" {
                    self.osc = true;
                    self.escape.clear();
                } else if self.escape.len() >= 32
                    || (self.escape != b"\x1b[" && (0x40..=0x7e).contains(&b))
                {
                    match self.escape.as_slice() {
                        b"\x1b[?1049h" | b"\x1b[?1047h" | b"\x1b[?47h" => {
                            self.alternate = true;
                            self.invalidate();
                        }
                        b"\x1b[?1049l" | b"\x1b[?1047l" | b"\x1b[?47l" => {
                            self.alternate = false;
                            self.invalidate();
                        }
                        _ => {}
                    }
                    self.escape.clear();
                }
                continue;
            }
            match b {
                0x1b => self.escape.push(b),
                b'\r' | b'\n' => {
                    self.line.clear();
                    self.valid = true;
                }
                0x20..=0xff if self.line.len() < 256 => {
                    self.line.push(b);
                    self.valid = true;
                }
                0x20..=0xff => self.valid = false,
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_zsh_and_virtual_environment_prompts_without_matching_prose() {
        for line in [
            "alice@mac ~ % ",
            "alice@mac Documents % ",
            "(venv) alice@host:~$ ",
            "(base) alice@mac ~ % ",
            "dev@host:~ ❯ ",
        ] {
            let mut prompt = Prompt::default();
            prompt.observe(line.as_bytes());
            assert!(prompt.ready(), "{line}");
        }
        for line in [
            "download is 100 % ",
            "Continue # ",
            "(warning) enter a value $ ",
        ] {
            let mut prompt = Prompt::default();
            prompt.observe(line.as_bytes());
            assert!(!prompt.ready(), "{line}");
        }
    }

    #[test]
    fn prompt_requires_an_empty_line_and_normal_screen() {
        let mut p = Prompt::default();
        p.observe(b"\x1b[31m[user@host ~]# \x1b[0m");
        assert!(p.ready());
        p.input(b"cat");
        p.observe(b"# ");
        assert!(!p.ready());
        p.input(b"\r");
        p.observe(b"\r\nPassword: ");
        assert!(!p.ready());
        p.observe(b"\r\n\x1b[?1049h$ ");
        assert!(!p.ready());
        p.observe(b"\x1b[?1049l\r\n$ ");
        assert!(p.ready());
    }
}
