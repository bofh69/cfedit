//! Exits on other maps that lead into a map, for the map editor: when a
//! map shrinks or its tiles move, it offers to fix them.
//!
//! Only exits and teleporters lying on a map are found, with a tile of
//! their own to lead to (not the map's entry point, which moves with the
//! map). Exits made by scripts, and paths written some other way than an
//! exit's `slaying`, are not.

use crate::access::Permission;
use crate::api::{ApiResult, SharedState, resolve};
use crate::archindex::ArchIndex;
use crate::auth::CurrentUser;
use axum::{
    Json,
    extract::{Path, State},
};
use cf_formats::check::resolve_map_path;
use serde::Serialize;

const EXIT: i64 = 66;
const TELEPORTER: i64 = 41;

/// An exit on another map that leads to a tile of this one.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ExitInto {
    /// The map it is on (`maps/…`).
    pub file: String,
    /// Where it lies on that map.
    pub x: i64,
    pub y: i64,
    pub arch: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// The tile it leads to.
    pub hp: i64,
    pub sp: i64,
}

/// The exits on map `file` (its text `text`) that lead to a tile of map
/// `target`.
pub fn exits_into(
    file: &str,
    text: &str,
    target: &str,
    index: Option<&ArchIndex>,
) -> Vec<ExitInto> {
    let mut out = Vec::new();
    if file == target {
        return out;
    }
    let Ok(Some(doc)) = cf_formats::parse(text) else {
        return out;
    };
    for (k, o) in doc.objects().enumerate() {
        // The header object is the map itself.
        if k == 0 && o.name == "map" {
            continue;
        }
        let info = index.and_then(|i| i.arches.get(&o.name));
        let kind = o
            .attr("type")
            .and_then(|v| v.trim().parse().ok())
            .or_else(|| info.and_then(|a| a.kind))
            .unwrap_or(0);
        if kind != EXIT && kind != TELEPORTER {
            continue;
        }
        let Some(slaying) = o.attr("slaying").map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if slaying.starts_with("/!") || slaying.starts_with("/random/") || slaying.starts_with('~')
        {
            continue;
        }
        if resolve_map_path(file, slaying).as_deref() != Some(target) {
            continue;
        }
        // Unset coordinates come from the arch; most exit arches say -1 -1.
        let dest = info.and_then(|a| a.dest);
        let num = |key: &str, d: Option<i64>| {
            o.attr(key)
                .and_then(|v| v.trim().parse().ok())
                .or(d)
                .unwrap_or(0)
        };
        let hp = num("hp", dest.map(|d| d[0]));
        let sp = num("sp", dest.map(|d| d[1]));
        if hp == -1 && sp == -1 {
            continue;
        }
        out.push(ExitInto {
            file: file.to_string(),
            x: o.int_attr("x", 0),
            y: o.int_attr("y", 0),
            arch: o.name.clone(),
            name: o.attr("name").map(|n| n.trim().to_string()),
            hp,
            sp,
        });
    }
    out
}

/// The exits on maps the user may read that lead into map `path`.
pub async fn exits_into_map(
    State(state): State<SharedState>,
    user: CurrentUser,
    Path(path): Path<String>,
) -> ApiResult<Json<Vec<ExitInto>>> {
    resolve(&state, &path)?;
    user.require(&state, &path, Permission::Read).await?;
    let access = user.access(&state).await?;
    // Without arches, exits are only known by a `type` of their own.
    let index = crate::api::arch_index(&state).await.ok();
    // Every path to the map ends in its file name.
    let base = path.rsplit('/').next().unwrap_or(&path).to_string();
    let mut out = Vec::new();
    for repo in &state.repositories {
        let head = repo.head().await?;
        let wanted: Vec<String> = repo
            .grep_files(&head, &[&base])
            .await?
            .into_iter()
            .filter(|rel| access.can(&format!("{}/{rel}", repo.mount), Permission::Read))
            .collect();
        let contents = repo.read_many(&head, &wanted).await?;
        for (rel, bytes) in wanted.iter().zip(contents) {
            let Some(text) = bytes.and_then(|b| String::from_utf8(b).ok()) else {
                continue;
            };
            if !text.starts_with("arch map") {
                continue;
            }
            let file = format!("{}/{rel}", repo.mount);
            out.extend(exits_into(&file, &text, &path, index.as_deref()));
        }
    }
    out.sort_by(|a, b| (&a.file, a.y, a.x).cmp(&(&b.file, b.y, b.x)));
    Ok(Json(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archindex::ArchInfo;

    #[test]
    fn finds_exits_to_tiles_of_the_map() {
        let mut index = ArchIndex::default();
        index.arches.insert(
            "exit".into(),
            ArchInfo {
                kind: Some(EXIT),
                dest: Some([-1, -1]),
                ..Default::default()
            },
        );
        index.arches.insert(
            "stairs".into(),
            ArchInfo {
                kind: Some(EXIT),
                ..Default::default()
            },
        );
        let text = "arch map\nwidth 5\nend\n\
            arch exit\nx 1\ny 2\nslaying b\nhp 3\nsp 4\nend\n\
            arch exit\nslaying /t/b\nend\n\
            arch stairs\nx 2\nname down\nslaying ../t/b\nend\n\
            arch door\nslaying b\nhp 1\nend\n\
            arch sign\ntype 66\nx 4\nslaying /t/b\nhp 7\nsp 8\nend\n\
            arch exit\nslaying /t/c\nhp 1\nsp 1\nend\n";
        let found = exits_into("maps/t/a", text, "maps/t/b", Some(&index));
        let at: Vec<_> = found.iter().map(|e| (e.x, e.y, e.hp, e.sp)).collect();
        // The entry-point exit, the door and the exit elsewhere are left out;
        // stairs with no coordinates lead to 0, 0.
        assert_eq!(at, vec![(1, 2, 3, 4), (2, 0, 0, 0), (4, 0, 7, 8)]);
        assert_eq!(found[1].name.as_deref(), Some("down"));
        assert!(exits_into("maps/t/b", text, "maps/t/b", Some(&index)).is_empty());
    }
}
