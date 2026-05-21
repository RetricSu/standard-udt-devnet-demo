use std::env;

use standard_udt_types::metadata::{
    AccessListRange, AccessListShard, Authority, AuthorityType, SudtMeta, XudtMeta,
};

fn parse_u8(s: &str) -> Result<u8, String> {
    if let Some(hex) = s.strip_prefix("0x") {
        u8::from_str_radix(hex, 16).map_err(|e| format!("invalid u8 hex: {e}"))
    } else {
        s.parse::<u8>().map_err(|e| format!("invalid u8: {e}"))
    }
}

fn parse_h256(s: &str) -> Result<[u8; 32], String> {
    let raw = s.strip_prefix("0x").unwrap_or(s);
    let bytes = hex::decode(raw).map_err(|e| format!("invalid hex: {e}"))?;
    if bytes.len() != 32 {
        return Err(format!("expected 32 bytes, got {}", bytes.len()));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

fn authority_input_lock(lock_hash: [u8; 32]) -> Authority {
    Authority {
        authority_type: AuthorityType::InputLock,
        script_hash: lock_hash,
        script: None,
    }
}

fn print_hex(bytes: Vec<u8>) {
    println!("0x{}", hex::encode(bytes));
}

fn encode_sudt_meta_untracked(mint: [u8; 32]) -> Result<(), String> {
    let meta = SudtMeta {
        config_flags: 0,
        current_supply: 0,
        decimals: 8,
        name: b"Demo sUDT".to_vec(),
        symbol: b"sUDT".to_vec(),
        uri: Vec::new(),
        extra_data: Vec::new(),
        mint_authority: Some(authority_input_lock(mint)),
        metadata_authority: None,
    };
    let bytes = meta
        .to_bytes()
        .map_err(|e| format!("encode sudt-meta failed: {e:?}"))?;
    print_hex(bytes);
    Ok(())
}

fn encode_xudt_meta(flags: u8, mint: [u8; 32], access: [u8; 32]) -> Result<(), String> {
    let meta = XudtMeta {
        config_flags: flags,
        current_supply: 0,
        decimals: 8,
        name: b"Demo xUDT".to_vec(),
        symbol: b"xUDT".to_vec(),
        uri: Vec::new(),
        extra_data: Vec::new(),
        mint_authority: Some(authority_input_lock(mint)),
        metadata_authority: None,
        access_authority: Some(authority_input_lock(access)),
        extensions: Vec::new(),
    };
    let bytes = meta
        .to_bytes()
        .map_err(|e| format!("encode xudt-meta failed: {e:?}"))?;
    print_hex(bytes);
    Ok(())
}

fn encode_access_shard(mut entries: Vec<[u8; 32]>) -> Result<(), String> {
    entries.sort();
    entries.dedup();

    let shard = AccessListShard {
        range: AccessListRange {
            start: [0u8; 32],
            end: [0xffu8; 32],
        },
        entries,
    };

    let bytes = shard
        .to_bytes()
        .map_err(|e| format!("encode access-shard failed: {e:?}"))?;
    print_hex(bytes);
    Ok(())
}

fn usage() {
    eprintln!(
        "usage:\n  \
  udt-encoder sudt-meta-untracked <mint_lock_hash>\n  \
  udt-encoder xudt-meta <flags_u8_or_hex> <mint_lock_hash> <access_lock_hash>\n  \
  udt-encoder access-shard <entry_lock_hash_csv_or_dash>"
    );
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        usage();
        std::process::exit(2);
    }

    let result = match args[1].as_str() {
        "sudt-meta-untracked" => {
            if args.len() != 3 {
                Err("sudt-meta-untracked requires 1 arg".to_string())
            } else {
                parse_h256(&args[2]).and_then(encode_sudt_meta_untracked)
            }
        }
        "xudt-meta" => {
            if args.len() != 5 {
                Err("xudt-meta requires 3 args".to_string())
            } else {
                parse_u8(&args[2]).and_then(|flags| {
                    parse_h256(&args[3]).and_then(|mint| {
                        parse_h256(&args[4])
                            .and_then(|access| encode_xudt_meta(flags, mint, access))
                    })
                })
            }
        }
        "access-shard" => {
            if args.len() != 3 {
                Err("access-shard requires 1 arg".to_string())
            } else {
                let entries_result: Result<Vec<[u8; 32]>, String> =
                    if args[2] == "-" || args[2].trim().is_empty() {
                        Ok(Vec::new())
                    } else {
                        args[2].split(',').map(|part| parse_h256(part.trim())).collect()
                    };
                entries_result.and_then(encode_access_shard)
            }
        }
        _ => Err(format!("unknown command: {}", args[1])),
    };

    if let Err(err) = result {
        eprintln!("error: {err}");
        usage();
        std::process::exit(1);
    }
}
