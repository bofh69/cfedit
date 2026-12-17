//! An index of arches, faces and animations from the arch repository, used
//! to draw maps with their real images.
//!
//! Naming in crossfire-arch: the image for face `wall_1.111` is
//! `wall_1.base.111.png` (other image sets, such as `clsc`, use another
//! middle part). Animations are `animation NAME … mina` blocks in `.face`
//! files. A multi-part arch is `Object head … end`, then `More` and
//! `Object part … end` for each part, with `x`/`y` offsets from the head.

use cf_formats::{FileKind, Item};
use serde::Serialize;
use std::collections::BTreeMap;

/// The image set preferred when a face has several.
const PREFERRED_SET: &str = "base";

#[derive(Debug, Clone, Serialize, Default, PartialEq, Eq)]
pub struct ArchInfo {
    /// The face to draw, or `None` when the arch has none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub face: Option<String>,
    /// The animation, if any; its first frame is used when `face` is missing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub animation: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_floor: bool,
    /// Blocks the view (`blocksview 1`): walls, and the black `blocked`
    /// squares round a map. Flood fill keeps such tiles apart from empty ones.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub blocksview: bool,
    /// Floor smoothing level; neighbours with a higher level blend onto
    /// this tile.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub smoothlevel: Option<i64>,
    /// For multi-part arches: the smallest and largest part offsets,
    /// `[min_x, min_y, max_x, max_y]`, relative to the head.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bounds: Option<[i64; 4]>,
    /// For multi-part arches whose parts have faces of their own (such as
    /// the towns on the world maps, built from single-tile pieces): each
    /// part's offset from the head and face, the head first. Absent when
    /// every part shows the head's face, which is then one big image.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parts: Option<Vec<(i64, i64, String)>>,
    /// For multi-part arches: the offsets of the parts, the head included,
    /// that do not stop walking. Applying any part applies the head, so
    /// these are where a big exit, such as a building, is entered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub open_parts: Option<Vec<[i64; 2]>>,
    /// The object type (`type` in the arch), when not 0. The editor uses it
    /// to find exits and teleporters.
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub kind: Option<i64>,
    /// For exits and teleporters: the `hp` and `sp` (destination x and y)
    /// the arch sets, which map objects inherit; `-1 -1` means the target
    /// map's entry point.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dest: Option<[i64; 2]>,
    /// Stops walking (`no_pass 1`, or `move_block` with `walk` or `all`).
    /// The editor's checks use it for entry points.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub blocks: bool,
    /// A monster or another living thing (`alive 1`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub alive: bool,
    /// Cannot be picked up (`no_pick 1`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub no_pick: bool,
    /// The weight in grams, when set; an object weighing nothing cannot
    /// be picked up either.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weight: Option<i64>,
    /// The treasure list objects of this arch get (`randomitems`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub randomitems: Option<String>,
    /// A monster (`monster 1`), which the server counts, with its `exp`,
    /// when it works out a map's difficulty.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub monster: bool,
    /// Makes monsters (`generator 1`): counted with what it makes.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub generator: bool,
    /// The experience for killing it, when not 0.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exp: Option<i64>,
    /// The light the arch gives off (`glow_radius`), when not 0. The
    /// server ignores a negative one, but it is passed on as it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glow_radius: Option<i64>,
    /// How a monster moves while it has no enemy, and how it attacks
    /// (`attack_movement`), when not 0.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attack_movement: Option<i64>,
    /// Never moves (`stand_still 1`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub stand_still: bool,
    /// Wanders at random while it has no enemy (`random_movement 1`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub random_movement: bool,
    /// What a generator makes (and what other objects turn into).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub other_arch: Option<String>,
    /// The level, when not 0: the editor's checks compare a monster's with
    /// the map's difficulty.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub level: Option<i64>,
    /// Does not attack players (`friendly 1` or `unaggressive 1`), as
    /// shopkeepers and other townsfolk.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub peaceful: bool,
    /// Can be pushed out of the way (`can_roll 1`), as boulders: it blocks
    /// walking, but does not wall anything in.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub rolls: bool,
    /// Not seen in the game (`invisible` other than 0), as `dungeon_magic`
    /// and other markers that only the server uses.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub invisible: bool,
    /// The `slaying` the arch sets, which map objects inherit when they set
    /// none: the key string of keys and doors, what an altar takes, where
    /// an exit leads.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slaying: Option<String>,
    /// How it moves (`move_type`), as written: `boat` for ships.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub move_type: Option<String>,
    /// What movement it stops (`move_block`), as written: sea has
    /// `all -boat`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub move_block: Option<String>,
    /// What movement it lets onto its tile whatever else is there
    /// (`move_allow`): ships let players walk onto them on the sea.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub move_allow: Option<String>,
    /// The arch's category in the arch browser: the folder of its `.arc`
    /// file (such as `floor/grass`), or its `editor_folder` when it sets one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    /// How the server animates objects of this arch, for arches with an
    /// animation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anim: Option<AnimTiming>,
}

/// What decides how the server animates an object (see `animate_object`
/// and `process_events` in the server): the arch's values, which map
/// objects may override.
#[derive(Debug, Clone, Serialize, Default, PartialEq, Eq)]
pub struct AnimTiming {
    /// `speed`, as written: only objects that act (speed not 0) animate,
    /// unless the client does it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub speed: Option<String>,
    /// `anim_speed`: ticks per frame (0: a frame each time the object acts).
    /// The server keeps it in a byte, so -1 is 255.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anim_speed: Option<i64>,
    /// Animated at all: set by `animation`, unless `is_animated 0`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub animated: bool,
    /// Animated by the client, in step or from a random frame.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub client_sync: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub client_random: bool,
    /// `direction`, which picks the frames of an animation with facings.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub direction: Option<i64>,
}

/// The number a C `atoi` reads at the start of `v` (`1.0` is 1).
fn leading_int(v: &str) -> Option<i64> {
    let v = v.trim();
    let end = v
        .char_indices()
        .find(|&(i, c)| !(c.is_ascii_digit() || (i == 0 && (c == '-' || c == '+'))))
        .map_or(v.len(), |(i, _)| i);
    v[..end].parse().ok()
}

/// The animation values of an arch with an animation.
fn anim_timing(o: &cf_formats::Object) -> Option<AnimTiming> {
    let animation = o.attr("animation").map(str::trim)?;
    if animation.is_empty() || animation == "NONE" {
        return None;
    }
    let flag = |k: &str| o.attr(k).is_some_and(|v| leading_int(v).unwrap_or(0) != 0);
    Some(AnimTiming {
        speed: o
            .attr("speed")
            .map(|v| v.trim().to_string())
            .filter(|v| v.parse::<f64>().is_ok_and(|f| f != 0.0)),
        anim_speed: o
            .attr("anim_speed")
            .and_then(leading_int)
            .map(|n| n & 0xff)
            .filter(|n| *n != 0),
        animated: o
            .attr("is_animated")
            .is_none_or(|v| leading_int(v).unwrap_or(0) != 0),
        client_sync: flag("client_anim_sync"),
        client_random: flag("client_anim_random"),
        direction: Some(o.int_attr("direction", 0)).filter(|d| *d != 0),
    })
}

/// A treasure list from a `.trs` file.
#[derive(Debug, Clone, Serialize, Default, PartialEq, Eq)]
pub struct TreasureInfo {
    /// The `.trs` file that defines it.
    pub file: String,
    /// A `treasureone` list (one entry is picked), not `treasure`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub one: bool,
    /// The lists its entries name (`list NAME`), each once, in order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lists: Vec<String>,
}

/// Whether a `move_block` value stops walking: `all` or `walk`, unless
/// taken away again (`all -walk`).
fn blocks_walking(v: &str) -> bool {
    let mut walk = false;
    for t in v.split_whitespace() {
        match t {
            "all" | "walk" => walk = true,
            "-all" | "-walk" => walk = false,
            _ => {}
        }
    }
    walk
}

/// A `move_*` value as written, when set to anything but nothing (`0`).
fn moves(v: Option<&str>) -> Option<String> {
    v.map(str::trim)
        .filter(|v| !v.is_empty() && *v != "0")
        .map(str::to_string)
}

/// Bump when the serialised index changes shape, so clients holding an
/// index for the same commit fetch the new one.
pub const INDEX_FORMAT: u32 = 18;

#[derive(Debug, Clone, Serialize, Default)]
pub struct ArchIndex {
    /// The arch repository commit the index was built from.
    pub commit: String,
    /// Pixel size of one map tile in the images.
    pub tile_size: u32,
    pub arches: BTreeMap<String, ArchInfo>,
    /// Animation name to its first frame's face.
    pub animations: BTreeMap<String, String>,
    /// Face name to the sprite sheet used to blend it onto neighbours
    /// (`smoothface` in `.face` files).
    pub smooth_faces: BTreeMap<String, String>,
    /// Treasure list name to where it is defined and the lists it uses.
    pub treasures: BTreeMap<String, TreasureInfo>,
    /// Face name to image path in the arch repository.
    #[serde(skip)]
    pub faces: BTreeMap<String, String>,
    /// Arch name to the `.arc` file that defines it.
    #[serde(skip)]
    pub sources: BTreeMap<String, String>,
    /// Every animation's frames, served on their own (`/face-index`).
    #[serde(skip)]
    pub frames: BTreeMap<String, Animation>,
}

/// An animation's frames, in order, and how many facings they are split into.
#[derive(Debug, Clone, Serialize, Default, PartialEq)]
pub struct Animation {
    pub frames: Vec<String>,
    pub facings: u32,
    /// The `.face` file that defines it.
    pub file: String,
}

/// Splits `dir/wall_1.base.111.png` into the face name and image set.
pub fn face_of_png(path: &str) -> Option<(String, &str)> {
    let file = path.rsplit('/').next()?.strip_suffix(".png")?;
    let (rest, number) = file.rsplit_once('.')?;
    let (name, set) = rest.rsplit_once('.')?;
    Some((format!("{name}.{number}"), set))
}

/// Builds the face table from the list of files in the arch repository.
pub fn faces_from_files(files: &[String]) -> BTreeMap<String, String> {
    let mut faces: BTreeMap<String, (String, bool)> = BTreeMap::new();
    for path in files {
        let Some((face, set)) = face_of_png(path) else {
            continue;
        };
        let preferred = set == PREFERRED_SET;
        match faces.get(&face) {
            Some((_, true)) => {}
            Some((_, false)) if !preferred => {}
            _ => {
                faces.insert(face, (path.clone(), preferred));
            }
        }
    }
    faces.into_iter().map(|(k, (p, _))| (k, p)).collect()
}

/// Reads a `.face` file: `animation NAME … mina` blocks (recording each
/// animation's frames, and its first frame in `animations`) and
/// `face NAME … end` blocks (recording `smoothface`).
pub fn add_face_file(
    path: &str,
    text: &str,
    animations: &mut BTreeMap<String, String>,
    smooth_faces: &mut BTreeMap<String, String>,
    frames: &mut BTreeMap<String, Animation>,
) {
    enum Block {
        None,
        Animation(String, bool),
        Face(String),
    }
    let mut block = Block::None;
    for line in text.lines().map(str::trim) {
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        match &mut block {
            Block::None => {
                if let Some(name) = line.strip_prefix("animation ") {
                    let name = name.trim().to_string();
                    frames.entry(name.clone()).or_insert(Animation {
                        frames: Vec::new(),
                        facings: 1,
                        file: path.to_string(),
                    });
                    block = Block::Animation(name, false);
                } else if let Some(name) = line.strip_prefix("face ") {
                    block = Block::Face(name.trim().to_string());
                }
            }
            Block::Animation(name, seen) => {
                if line == "mina" {
                    block = Block::None;
                } else if let Some(n) = line.strip_prefix("facings ") {
                    if let (Some(a), Ok(n)) = (frames.get_mut(name.as_str()), n.trim().parse()) {
                        a.facings = n;
                    }
                } else {
                    if !*seen {
                        animations
                            .entry(name.clone())
                            .or_insert_with(|| line.to_string());
                        *seen = true;
                    }
                    if let Some(a) = frames.get_mut(name.as_str()) {
                        a.frames.push(line.to_string());
                    }
                }
            }
            Block::Face(name) => {
                if line == "end" {
                    block = Block::None;
                } else if let Some(smooth) = line.strip_prefix("smoothface ") {
                    smooth_faces.insert(name.clone(), smooth.trim().to_string());
                }
            }
        }
    }
}

/// Adds the arches defined in the `.arc` file at `path` to the index, with
/// where each comes from and its folder.
pub fn add_arch_file(path: &str, text: &str, index: &mut ArchIndex) {
    let folder = path.rsplit_once('/').map(|(d, _)| d.to_string());
    for name in add_arches(text, &mut index.arches) {
        if let Some(info) = index.arches.get_mut(&name)
            && info.folder.is_none()
        {
            info.folder = folder.clone();
        }
        index.sources.insert(name, path.to_string());
    }
}

/// Adds the arches defined in an `.arc` file; returns their names. Parse
/// errors skip the file.
pub fn add_arches(text: &str, arches: &mut BTreeMap<String, ArchInfo>) -> Vec<String> {
    let mut names = Vec::new();
    let Ok(doc) = cf_formats::parse_as(text, FileKind::Arch) else {
        return names;
    };
    let mut head: Option<String> = None;
    // The current head's tails: offset, own face, and whether it stops
    // walking.
    let mut tails: Vec<Tail> = Vec::new();
    let mut after_more = false;
    for item in &doc.items {
        match item {
            Item::More(_) => after_more = true,
            Item::Object(o) => {
                if after_more && let Some(h) = &head {
                    let (x, y) = (o.int_attr("x", 0), o.int_attr("y", 0));
                    tails.push(Tail {
                        x,
                        y,
                        face: o.attr("face").map(|f| f.trim().to_string()),
                        blocks: object_blocks(o),
                    });
                    if let Some(info) = arches.get_mut(h) {
                        let b = info.bounds.get_or_insert([0, 0, 0, 0]);
                        *b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
                    }
                } else {
                    if let Some(info) = head.as_ref().and_then(|h| arches.get_mut(h)) {
                        set_parts(info, &tails);
                    }
                    tails.clear();
                    arches.insert(
                        o.name.clone(),
                        ArchInfo {
                            face: o.attr("face").map(|f| f.trim().to_string()),
                            animation: o.attr("animation").map(|a| a.trim().to_string()),
                            is_floor: o.attr("is_floor").is_some_and(|v| v.trim() == "1"),
                            blocksview: o.attr("blocksview").is_some_and(|v| v.trim() == "1"),
                            smoothlevel: Some(o.int_attr("smoothlevel", 0)).filter(|l| *l != 0),
                            bounds: None,
                            parts: None,
                            open_parts: None,
                            kind: Some(o.int_attr("type", 0)).filter(|t| *t != 0),
                            dest: (matches!(o.int_attr("type", 0), 41 | 66)
                                && (o.attr("hp").is_some() || o.attr("sp").is_some()))
                            .then(|| [o.int_attr("hp", 0), o.int_attr("sp", 0)]),
                            blocks: object_blocks(o),
                            alive: o.attr("alive").is_some_and(|v| v.trim() == "1"),
                            no_pick: o.attr("no_pick").is_some_and(|v| v.trim() == "1"),
                            weight: o.attr("weight").and_then(|w| w.trim().parse().ok()),
                            randomitems: o
                                .attr("randomitems")
                                .map(|v| v.trim().to_string())
                                .filter(|v| !v.is_empty()),
                            monster: o.attr("monster").is_some_and(|v| v.trim() == "1"),
                            generator: o.attr("generator").is_some_and(|v| v.trim() == "1"),
                            exp: Some(o.int_attr("exp", 0)).filter(|e| *e != 0),
                            glow_radius: Some(o.int_attr("glow_radius", 0)).filter(|r| *r != 0),
                            attack_movement: Some(o.int_attr("attack_movement", 0))
                                .filter(|m| *m != 0),
                            stand_still: o.attr("stand_still").is_some_and(|v| v.trim() == "1"),
                            random_movement: o
                                .attr("random_movement")
                                .is_some_and(|v| v.trim() == "1"),
                            other_arch: o
                                .attr("other_arch")
                                .map(|v| v.trim().to_string())
                                .filter(|v| !v.is_empty()),
                            level: Some(o.int_attr("level", 0)).filter(|l| *l != 0),
                            peaceful: ["friendly", "unaggressive"]
                                .iter()
                                .any(|k| o.attr(k).is_some_and(|v| v.trim() == "1")),
                            rolls: o.attr("can_roll").is_some_and(|v| v.trim() == "1"),
                            invisible: o.int_attr("invisible", 0) != 0,
                            slaying: o
                                .attr("slaying")
                                .map(|v| v.trim().to_string())
                                .filter(|v| !v.is_empty()),
                            move_type: moves(o.attr("move_type")),
                            move_block: moves(o.attr("move_block")),
                            move_allow: moves(o.attr("move_allow")),
                            folder: o
                                .attr("editor_folder")
                                .map(|v| v.trim().trim_matches('/').to_string())
                                .filter(|v| !v.is_empty()),
                            anim: anim_timing(o),
                        },
                    );
                    head = Some(o.name.clone());
                    names.push(o.name.clone());
                }
                after_more = false;
            }
            Item::Raw(_) => {}
        }
    }
    if let Some(info) = head.as_ref().and_then(|h| arches.get_mut(h)) {
        set_parts(info, &tails);
    }
    names
}

/// A tail of a multi-part arch: its offset from the head, its own face
/// (`None`: the head's), and whether it stops walking.
struct Tail {
    x: i64,
    y: i64,
    face: Option<String>,
    blocks: bool,
}

/// Whether an arch's object stops walking: `no_pass 1`, or `move_block`
/// with `walk` or `all`.
fn object_blocks(o: &cf_formats::Object) -> bool {
    o.attr("no_pass").is_some_and(|v| v.trim() == "1")
        || o.attr("move_block").is_some_and(blocks_walking)
}

/// Sets `open_parts` on a multi-part arch, and `parts` when one of its
/// tails has a face of its own.
fn set_parts(info: &mut ArchInfo, tails: &[Tail]) {
    if tails.is_empty() {
        return;
    }
    let mut open: Vec<[i64; 2]> = Vec::new();
    if !info.blocks {
        open.push([0, 0]);
    }
    open.extend(tails.iter().filter(|t| !t.blocks).map(|t| [t.x, t.y]));
    info.open_parts = Some(open);
    let Some(head) = &info.face else {
        return;
    };
    if tails
        .iter()
        .all(|t| t.face.as_ref().is_none_or(|f| f == head))
    {
        return;
    }
    let mut parts = vec![(0, 0, head.clone())];
    for t in tails {
        parts.push((t.x, t.y, t.face.clone().unwrap_or_else(|| head.clone())));
    }
    info.parts = Some(parts);
}

/// Adds the treasure lists defined in a `.trs` file, each with the lists
/// it uses (in any branch). A file the server could not read adds none.
pub fn add_treasure_file(path: &str, text: &str, out: &mut BTreeMap<String, TreasureInfo>) {
    let Ok(f) = cf_formats::treasure::TreasureFile::parse(text) else {
        return;
    };
    for l in f.lists() {
        out.insert(
            l.name.clone(),
            TreasureInfo {
                file: path.to_string(),
                one: l.one,
                lists: l.lists_used().into_iter().map(String::from).collect(),
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn animation_timing() {
        let mut arches = BTreeMap::new();
        add_arches(
            "Object fountain\nanimation fountain\nspeed 0.5\nend\n\
             Object torch\nanimation torch\nanim_speed -1\nis_animated 0\nend\n\
             Object lava\nanimation lava\nclient_anim_random 1\nanim_speed 1.0\nend\n\
             Object guard\nanimation guard\ndirection 3\nend\n\
             Object wall\nface wall.111\nend\n\
             Object none\nanimation NONE\nend\n",
            &mut arches,
        );
        let fountain = arches["fountain"].anim.clone().unwrap();
        assert_eq!(fountain.speed.as_deref(), Some("0.5"));
        assert!(fountain.animated && !fountain.client_sync);
        let torch = arches["torch"].anim.clone().unwrap();
        assert_eq!(torch.anim_speed, Some(255));
        assert!(!torch.animated);
        let lava = arches["lava"].anim.clone().unwrap();
        assert!(lava.client_random);
        assert_eq!(lava.anim_speed, Some(1));
        assert_eq!(arches["guard"].anim.clone().unwrap().direction, Some(3));
        assert_eq!(arches["wall"].anim, None);
        assert_eq!(arches["none"].anim, None);
    }

    #[test]
    fn png_names() {
        assert_eq!(
            face_of_png("floor/grass.base.111.png"),
            Some(("grass.111".into(), "base"))
        );
        assert_eq!(
            face_of_png("shop/store.clsc.x11.png"),
            Some(("store.x11".into(), "clsc"))
        );
        assert_eq!(face_of_png("misc/logs1.png"), None);
        assert_eq!(face_of_png("floor/grass.arc"), None);
    }

    #[test]
    fn base_set_wins() {
        let files: Vec<String> = ["a/s.clsc.x11.png", "a/s.base.x11.png", "b/t.clsc.111.png"]
            .map(String::from)
            .into();
        let faces = faces_from_files(&files);
        assert_eq!(faces["s.x11"], "a/s.base.x11.png");
        assert_eq!(faces["t.111"], "b/t.clsc.111.png");
    }

    #[test]
    fn face_file() {
        let (mut a, mut s, mut f) = (BTreeMap::new(), BTreeMap::new(), BTreeMap::new());
        add_face_file(
            "floor/titan.face",
            "animation titan\nfacings 2\ntitan.x71\ntitan.x72\nmina\nface titan.x71\nend\nface grass.111\nmagicmap green\nsmoothface grass_S.111\nend\n",
            &mut a,
            &mut s,
            &mut f,
        );
        assert_eq!(a["titan"], "titan.x71");
        assert_eq!(
            f["titan"],
            Animation {
                frames: vec!["titan.x71".into(), "titan.x72".into()],
                facings: 2,
                file: "floor/titan.face".into(),
            }
        );
        assert_eq!(s["grass.111"], "grass_S.111");
        assert!(!s.contains_key("titan.x71"));
    }

    #[test]
    fn treasure_file() {
        let mut t = BTreeMap::new();
        add_treasure_file(
            "shop/a.trs",
            "##\ntreasureone shop\n\tlist weapons\n\t\tchance 9\nmore\n\tarch bow\n\tyes\n\t\tlist weapons\n\tend\nmore\n\tlist ammo\nend\n\ntreasure weapons\n\tarch sword\nend\n",
            &mut t,
        );
        assert_eq!(
            t["shop"],
            TreasureInfo {
                file: "shop/a.trs".into(),
                one: true,
                lists: vec!["weapons".into(), "ammo".into()],
            }
        );
        assert!(!t["weapons"].one && t["weapons"].lists.is_empty());
    }

    #[test]
    fn folders() {
        let mut index = ArchIndex::default();
        add_arch_file(
            "floor/grass/grass.arc",
            "Object grass\nend\nObject portal\neditor_folder exit/magic_portal\nend\n",
            &mut index,
        );
        add_arch_file("top.arc", "Object top\nend\n", &mut index);
        assert_eq!(index.arches["grass"].folder.as_deref(), Some("floor/grass"));
        assert_eq!(
            index.arches["portal"].folder.as_deref(),
            Some("exit/magic_portal")
        );
        assert_eq!(index.arches["top"].folder, None);
        assert_eq!(index.sources["grass"], "floor/grass/grass.arc");
    }

    #[test]
    fn monsters_and_generators() {
        let mut arches = BTreeMap::new();
        add_arches(
            "Object orc\nmonster 1\nexp 40\nlevel 3\nattack_movement 69\nrandom_movement 1\nend\nObject statue\nmonster 1\nstand_still 1\nend\nObject guard\nunaggressive 1\nend\nObject boulder\ncan_roll 1\nend\nObject altar\nslaying food\nend\nObject ship\ntype 2\nmove_type boat\nmove_block boat\nmove_allow walk\nend\nObject sea\nmove_block all -boat\nend\nObject orc_gen\ngenerator 1\nother_arch orc\nexp 10\nend\nObject rock\nend\nObject marker\ninvisible 1\nend\n",
            &mut arches,
        );
        assert!(arches["marker"].invisible && !arches["rock"].invisible);
        assert!(arches["orc"].monster && !arches["orc"].generator);
        assert_eq!(arches["orc"].exp, Some(40));
        assert_eq!(arches["orc"].level, Some(3));
        assert!(!arches["orc"].peaceful && arches["guard"].peaceful);
        assert!(arches["boulder"].rolls && !arches["orc"].rolls);
        assert_eq!(arches["altar"].slaying.as_deref(), Some("food"));
        assert_eq!(arches["orc"].slaying, None);
        assert_eq!(arches["ship"].move_type.as_deref(), Some("boat"));
        assert_eq!(arches["ship"].move_allow.as_deref(), Some("walk"));
        assert_eq!(arches["sea"].move_block.as_deref(), Some("all -boat"));
        assert!(arches["sea"].blocks && !arches["ship"].blocks);
        assert!(arches["orc_gen"].generator);
        assert_eq!(arches["orc_gen"].other_arch.as_deref(), Some("orc"));
        assert_eq!(arches["orc"].attack_movement, Some(69));
        assert!(arches["orc"].random_movement && !arches["orc"].stand_still);
        assert!(arches["statue"].stand_still);
        assert_eq!(arches["statue"].attack_movement, None);
        assert_eq!(arches["rock"], ArchInfo::default());
    }

    #[test]
    fn open_parts() {
        let mut arches = BTreeMap::new();
        add_arches(
            "Object shop\ntype 66\nmove_block all\nend\nMore\nObject shop_2\ntype 66\nx 1\nmove_block all\nend\nMore\nObject shop_3\ntype 66\ny 1\nend\nMore\nObject shop_4\nx 1\ny 1\nno_pass 1\nend\nObject wall\nno_pass 1\nend\n",
            &mut arches,
        );
        assert_eq!(arches["shop"].open_parts, Some(vec![[0, 1]]));
        assert_eq!(arches["wall"].open_parts, None);
    }

    #[test]
    fn multipart_bounds() {
        let mut arches = BTreeMap::new();
        add_arches(
            "Object big\nface big.x11\nend\nMore\nObject big_2\nx -1\nend\nMore\nObject big_3\ny 1\nend\nObject floor\nis_floor 1\nsmoothlevel 30\nend\nObject exit\ntype 66\nhp -1\nsp -1\nend\nObject wall\nblocksview 1\nend\n",
            &mut arches,
        );
        assert_eq!(arches["big"].face.as_deref(), Some("big.x11"));
        assert_eq!(arches["big"].bounds, Some([-1, 0, 0, 1]));
        assert!(!arches.contains_key("big_2"));
        assert!(arches["floor"].is_floor);
        assert!(arches["wall"].blocksview);
        assert_eq!(arches["floor"].bounds, None);
        assert_eq!(arches["floor"].smoothlevel, Some(30));
        assert_eq!(arches["big"].smoothlevel, None);
        assert_eq!(arches["exit"].kind, Some(66));
        assert_eq!(arches["exit"].dest, Some([-1, -1]));
        assert_eq!(arches["floor"].kind, None);
        assert_eq!(arches["big"].parts, None);
    }

    #[test]
    fn multipart_faces_of_their_own() {
        let mut arches = BTreeMap::new();
        add_arches(
            "Object town\nface a.111\nend\nMore\nObject town.2\nface b.111\nx 1\nend\nMore\nObject town.3\ny 1\nend\nObject next\nface n.111\nend\n",
            &mut arches,
        );
        assert_eq!(
            arches["town"].parts,
            Some(vec![
                (0, 0, "a.111".to_string()),
                (1, 0, "b.111".to_string()),
                (0, 1, "a.111".to_string()),
            ])
        );
        assert_eq!(arches["next"].parts, None);
    }

    #[test]
    fn random_items() {
        let mut arches = BTreeMap::new();
        add_arches(
            "Object orc\nrandomitems orc\nend\nObject rock\nend\n",
            &mut arches,
        );
        assert_eq!(arches["orc"].randomitems.as_deref(), Some("orc"));
        assert_eq!(arches["rock"].randomitems, None);
    }

    #[test]
    fn blocking_living_and_pickable() {
        let mut arches = BTreeMap::new();
        add_arches(
            "Object wall\nno_pass 1\nno_pick 1\nend\nObject hedge\nmove_block all -fly_low\nend\nObject gap\nmove_block all -walk\nend\nObject orc\nalive 1\nweight 50000\nend\nObject coin\nweight 10\nend\nObject lamp\nglow_radius 3\nend\nObject shade\nglow_radius -1\nend\n",
            &mut arches,
        );
        assert_eq!(arches["lamp"].glow_radius, Some(3));
        assert_eq!(arches["shade"].glow_radius, Some(-1));
        assert_eq!(arches["coin"].glow_radius, None);
        assert!(arches["wall"].blocks && arches["wall"].no_pick);
        assert!(arches["hedge"].blocks);
        assert!(!arches["gap"].blocks);
        assert!(arches["orc"].alive);
        assert_eq!(arches["orc"].weight, Some(50000));
        assert_eq!(arches["coin"].weight, Some(10));
        assert!(!arches["coin"].no_pick && !arches["coin"].alive);
    }
}
