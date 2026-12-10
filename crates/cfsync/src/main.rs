//! `cfsync init | once | watch`: see the README's "Sync" section.

use cfsync::{Agent, Config};
use std::path::PathBuf;
use std::time::Duration;

const USAGE: &str = "\
usage:
  cfsync [--config FILE] init --server URL --token TOKEN --profile ID
         --datadir DIR --confdir DIR [--state-dir DIR]
  cfsync [--config FILE] once     sync once (for cron or Task Scheduler)
  cfsync [--config FILE] watch    sync whenever the profile changes

The configuration is cfsync.toml in the current directory unless --config
names another. Set CFSYNC_TOKEN instead of --token to keep the token out of
the process list.";

fn main() -> std::process::ExitCode {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut config = PathBuf::from("cfsync.toml");
    if let Some(i) = args.iter().position(|a| a == "--config") {
        if i + 1 >= args.len() {
            return fail("--config needs a file");
        }
        config = PathBuf::from(args.remove(i + 1));
        args.remove(i);
    }
    let Some(command) = args.first().cloned() else {
        eprintln!("{USAGE}");
        return std::process::ExitCode::from(2);
    };
    let rt = match tokio::runtime::Runtime::new() {
        Ok(rt) => rt,
        Err(e) => return fail(&e.to_string()),
    };
    let result = match command.as_str() {
        "init" => init(&config, &args[1..]),
        "once" => rt.block_on(once(&config)),
        "watch" => rt.block_on(watch(&config)),
        "-h" | "--help" | "help" => {
            println!("{USAGE}");
            Ok(())
        }
        other => Err(format!("unknown command {other}\n\n{USAGE}")),
    };
    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => fail(&e),
    }
}

fn fail(e: &str) -> std::process::ExitCode {
    eprintln!("cfsync: {e}");
    std::process::ExitCode::FAILURE
}

fn init(path: &std::path::Path, args: &[String]) -> Result<(), String> {
    let mut opts = std::collections::HashMap::new();
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let name = a
            .strip_prefix("--")
            .ok_or_else(|| format!("unexpected {a}\n\n{USAGE}"))?;
        let value = it.next().ok_or_else(|| format!("--{name} needs a value"))?;
        opts.insert(name.to_string(), value.clone());
    }
    let need = |k: &str| {
        opts.get(k)
            .cloned()
            .ok_or_else(|| format!("init needs --{k}\n\n{USAGE}"))
    };
    let token = match opts.get("token") {
        Some(t) => t.clone(),
        None => std::env::var("CFSYNC_TOKEN").unwrap_or_default(),
    };
    let profile: i64 = need("profile")?
        .parse()
        .map_err(|_| "--profile is the profile's number".to_string())?;
    let state = opts
        .get("state-dir")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("cfsync-state"));
    let config = Config::crossfire(
        &need("server")?,
        &token,
        profile,
        &std::path::absolute(&state).map_err(|e| e.to_string())?,
        &PathBuf::from(need("datadir")?),
        &PathBuf::from(need("confdir")?),
    );
    if path.exists() {
        return Err(format!("{} exists; remove it first", path.display()));
    }
    let text = toml::to_string_pretty(&config).map_err(|e| e.to_string())?;
    let text = format!(
        "{text}\n# Commands to run after a sync, e.g.:\n\
         # [[hook]]\n# paths = [\"arch/**\"]\n# command = \"systemctl restart crossfire\"\n"
    );
    write_private(path, &text).map_err(|e| format!("{}: {e}", path.display()))?;
    println!("wrote {}", path.display());
    Ok(())
}

/// The file holds a token: readable by its owner only.
fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    std::io::Write::write_all(&mut o.open(path)?, text.as_bytes())
}

fn agent(path: &std::path::Path) -> Result<Agent, String> {
    let mut config = Config::load(path)?;
    if config.token.is_empty()
        && let Ok(t) = std::env::var("CFSYNC_TOKEN")
    {
        config.token = t;
    }
    Agent::new(config)
}

fn show(r: &cfsync::Report) {
    println!(
        "generation {}: {} changed, {} conflicts, {} errors",
        r.generation,
        r.changed.len(),
        r.conflicts.len(),
        r.errors.len()
    );
    for c in &r.conflicts {
        eprintln!("conflict: {c}");
    }
    for e in &r.errors {
        eprintln!("error: {e}");
    }
}

async fn once(path: &std::path::Path) -> Result<(), String> {
    let r = agent(path)?.sync_once().await?;
    show(&r);
    if r.errors.is_empty() {
        Ok(())
    } else {
        Err("the sync had errors".into())
    }
}

async fn watch(path: &std::path::Path) -> Result<(), String> {
    let agent = agent(path)?;
    let mut generation;
    let mut wait = Duration::from_secs(5);
    loop {
        match agent.sync_once().await {
            Ok(r) => {
                show(&r);
                generation = r.generation;
                wait = Duration::from_secs(5);
            }
            Err(e) => {
                eprintln!("cfsync: {e}; trying again in {}s", wait.as_secs());
                tokio::time::sleep(wait).await;
                wait = (wait * 2).min(Duration::from_secs(300));
                continue;
            }
        }
        // Wait for the next change; on errors, sync again after a pause.
        loop {
            match agent.watch(generation).await {
                Ok(g) if g != generation => break,
                Ok(_) => {}
                Err(e) => {
                    eprintln!("cfsync: {e}; trying again in {}s", wait.as_secs());
                    tokio::time::sleep(wait).await;
                    wait = (wait * 2).min(Duration::from_secs(300));
                    break;
                }
            }
        }
    }
}
