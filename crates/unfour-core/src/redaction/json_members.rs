use serde::de::{Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use std::collections::HashSet;

/// Inspect decoded member names before a JSON object is collapsed into a map.
/// Non-JSON bodies still follow their format-specific projection.
pub fn has_duplicate_json_members(text: &str) -> bool {
    serde_json::from_str::<Members>(text).is_ok_and(|members| members.duplicate)
}

#[derive(Default)]
struct Members {
    duplicate: bool,
}

impl<'de> Deserialize<'de> for Members {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(Members::default())
    }
}

impl<'de> Visitor<'de> for Members {
    type Value = Self;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a JSON value")
    }

    fn visit_map<M: MapAccess<'de>>(mut self, mut map: M) -> Result<Self, M::Error> {
        let mut keys = HashSet::new();
        while let Some(key) = map.next_key::<String>()? {
            self.duplicate |= !keys.insert(key);
            self.duplicate |= map.next_value::<Self>()?.duplicate;
        }
        Ok(self)
    }

    fn visit_seq<S: SeqAccess<'de>>(mut self, mut seq: S) -> Result<Self, S::Error> {
        while let Some(child) = seq.next_element::<Self>()? {
            self.duplicate |= child.duplicate;
        }
        Ok(self)
    }

    fn visit_unit<E>(self) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_bool<E>(self, _: bool) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_str<E>(self, _: &str) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_i64<E>(self, _: i64) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_u64<E>(self, _: u64) -> Result<Self, E> {
        Ok(self)
    }
    fn visit_f64<E>(self, _: f64) -> Result<Self, E> {
        Ok(self)
    }
}

#[test]
fn review_regression_duplicate_keys_are_scoped_to_each_json_object() {
    assert!(has_duplicate_json_members(r#"{"k":0,"k":null}"#));
    assert!(has_duplicate_json_members(
        r#"[{"a":[{"k":true,"\u006b":-1.5}]}]"#
    ));
    assert!(!has_duplicate_json_members(
        r#"{"a":[{"k":1,"K":false},{"k":-2}],"k":"plain"}"#
    ));
    assert!(!has_duplicate_json_members("k=one&k=two"));
}
