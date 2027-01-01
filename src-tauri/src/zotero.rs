//! Reads the Zotero app's library through its local interface. Only ever asks,
//! and only on this computer.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;
use tauri::Url;

pub const ADDRESS: ([u8; 4], u16) = ([127, 0, 0, 1], 23119);

const PAGE: usize = 100;
const MAX_ITEMS: usize = 50_000;
const MAX_REPLY: u64 = 64 << 20;

/// What a PDF is, as far as Zotero knows.
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// The attachment's key, which stays the same between imports.
    key: String,
    pub path: String,
    title: String,
    authors: String,
    year: String,
    journal: String,
    doi: String,
    tags: Vec<String>,
    collections: Vec<String>,
}

#[derive(Serialize, Debug)]
pub struct Collection {
    key: String,
    name: String,
    parent: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct Library {
    pub items: Vec<Item>,
    collections: Vec<Collection>,
    /// PDFs Zotero lists but which are not on this computer.
    absent: usize,
}

const CLOSED: &str = "Zotero is not answering. Open Zotero on this computer and try again.";
const REFUSED: &str = "Zotero is open but does not let other programs read it. In Zotero, go to Settings → Advanced and tick “Allow other applications on this computer to communicate with Zotero”, then try again.";

fn get(address: SocketAddr, path: &str) -> Result<Vec<u8>, String> {
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(3)).map_err(|_| CLOSED)?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(60)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    // Sent in one piece; some servers answer after the first.
    let request = format!(
        "GET /api/users/0/{path} HTTP/1.0\r\nHost: {address}\r\nUser-Agent: FastReader\r\nZotero-API-Version: 3\r\nAccept: */*\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).map_err(|_| CLOSED)?;
    let mut reply = Vec::new();
    let mut limited = stream.take(MAX_REPLY);
    limited.read_to_end(&mut reply).map_err(|_| "Zotero stopped answering part-way. Try again.")?;
    let split = reply.windows(4).position(|w| w == b"\r\n\r\n").ok_or("Zotero sent an unreadable answer.")?;
    let head = String::from_utf8_lossy(&reply[..split]).to_ascii_lowercase();
    match head.split_whitespace().nth(1) {
        Some("200") => Ok(reply.split_off(split + 4)),
        Some("403") => Err(REFUSED.into()),
        Some(code) => Err(format!("Zotero could not answer (error {code}). It may need updating to version 7 or newer.")),
        None => Err("Zotero sent an unreadable answer.".into()),
    }
}

/// Every entry of a list, a page at a time.
fn list(address: SocketAddr, what: &str) -> Result<Vec<Value>, String> {
    let mut all: Vec<Value> = Vec::new();
    while all.len() < MAX_ITEMS {
        let bytes = get(address, &format!("{what}?format=json&limit={PAGE}&start={}", all.len()))?;
        let page: Vec<Value> = serde_json::from_slice(&bytes).map_err(|_| "Zotero sent an unreadable answer.")?;
        let count = page.len();
        // A server that ignores the page size sends everything at once.
        let repeated = page.first().is_some_and(|f| all.first().is_some_and(|a| a["key"] == f["key"]));
        if repeated {
            break;
        }
        all.extend(page);
        if count != PAGE {
            break;
        }
    }
    Ok(all)
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().trim().to_owned()
}

fn strings(value: &Value, field: Option<&str>) -> Vec<String> {
    let all = value.as_array().map(Vec::as_slice).unwrap_or_default();
    all.iter().map(|v| text(field.map_or(v, |f| &v[f]))).filter(|s| !s.is_empty()).collect()
}

/// The first four digits in a row: dates come as "2021-03", "March 2021" and so on.
fn year(date: &str) -> String {
    let digits: Vec<char> = date.chars().collect();
    digits
        .windows(4)
        .find(|w| w.iter().all(char::is_ascii_digit))
        .map(|w| w.iter().collect())
        .unwrap_or_default()
}

fn authors(creators: &Value) -> String {
    let all = creators.as_array().map(Vec::as_slice).unwrap_or_default();
    let named: Vec<String> = all
        .iter()
        .map(|c| if c["name"].is_string() { text(&c["name"]) } else { format!("{} {}", text(&c["firstName"]), text(&c["lastName"])).trim().to_owned() })
        .filter(|n| !n.is_empty())
        .collect();
    named.join("; ")
}

fn local_path(href: &str) -> Option<String> {
    // One naming another computer would make Windows sign in to it.
    let path = Url::parse(href.trim()).ok().filter(|u| u.scheme() == "file" && u.host_str().is_none_or(str::is_empty))?.to_file_path().ok()?;
    path.to_str().map(str::to_owned)
}

pub fn read(address: impl Into<SocketAddr>) -> Result<Library, String> {
    let address = address.into();
    let collections = list(address, "collections")?
        .iter()
        .map(|c| Collection {
            key: text(&c["key"]),
            name: text(&c["data"]["name"]),
            // Zotero says `false` for "none".
            parent: c["data"]["parentCollection"].as_str().map(str::to_owned),
        })
        .collect();
    let all = list(address, "items")?;
    let by_key: HashMap<&str, &Value> = all.iter().filter_map(|i| Some((i["key"].as_str()?, &i["data"]))).collect();
    let mut items = Vec::new();
    let mut absent = 0;
    for entry in &all {
        let data = &entry["data"];
        if data["itemType"] != "attachment" || data["contentType"] != "application/pdf" {
            continue;
        }
        let key = text(&entry["key"]);
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric()) {
            continue;
        }
        let path = local_path(&text(&entry["links"]["enclosure"]["href"])).or_else(|| {
            let bytes = get(address, &format!("items/{key}/file/view/url")).ok()?;
            local_path(std::str::from_utf8(&bytes).ok()?)
        });
        let Some(path) = path.filter(|p| std::path::Path::new(p).is_file()) else {
            absent += 1;
            continue;
        };
        // The details are on the entry the file is attached to, if any.
        let about = data["parentItem"].as_str().and_then(|k| by_key.get(k).copied()).unwrap_or(data);
        let journal = ["publicationTitle", "proceedingsTitle", "bookTitle", "publisher"]
            .iter()
            .map(|f| text(&about[*f]))
            .find(|t| !t.is_empty())
            .unwrap_or_default();
        items.push(Item {
            key,
            path,
            title: text(&about["title"]),
            authors: authors(&about["creators"]),
            year: year(&text(&about["date"])),
            journal,
            doi: text(&about["DOI"]),
            tags: strings(&about["tags"], Some("tag")),
            collections: strings(&about["collections"], None),
        });
    }
    Ok(Library { items, collections, absent })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A stand-in for Zotero that answers from a table.
    fn serve(answers: Vec<(&'static str, String)>) -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut buffer = [0; 2048];
                let n = stream.read(&mut buffer).unwrap();
                let request = String::from_utf8_lossy(&buffer[..n]).into_owned();
                let path = request.split_whitespace().nth(1).unwrap();
                let (status, body) = match answers.iter().find(|(p, _)| path.starts_with(&format!("/api/users/0/{p}"))) {
                    Some((_, body)) => ("200 OK", body.as_str()),
                    None => ("403 Forbidden", "Request not allowed"),
                };
                write!(stream, "HTTP/1.0 {status}\r\nContent-Type: application/json\r\n\r\n{body}").unwrap();
            }
        });
        address
    }

    #[test]
    fn joins_files_to_their_details() {
        let dir = std::env::temp_dir().join(format!("pdfr-zotero-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a paper.pdf");
        std::fs::write(&file, b"%PDF").unwrap();
        let href = Url::from_file_path(&file).unwrap();
        let items = format!(
            r#"[{{"key":"P1","data":{{"itemType":"journalArticle","title":"On Things","date":"March 2021","DOI":"10.1/x","publicationTitle":"J. Things",
              "creators":[{{"firstName":"Ada","lastName":"Byron"}},{{"name":"A Group"}}],"tags":[{{"tag":"maths"}}],"collections":["C1"]}}}},
              {{"key":"A1","data":{{"itemType":"attachment","contentType":"application/pdf","parentItem":"P1"}},"links":{{"enclosure":{{"href":"{href}"}}}}}},
              {{"key":"A2","data":{{"itemType":"attachment","contentType":"application/pdf"}},"links":{{"enclosure":{{"href":"file:///nowhere/b.pdf"}}}}}},
              {{"key":"A3","data":{{"itemType":"attachment","contentType":"text/html"}}}}]"#
        );
        let collections = r#"[{"key":"C1","data":{"name":"Reading","parentCollection":false}}]"#;
        let library = read(serve(vec![("collections", collections.into()), ("items", items)])).unwrap();
        assert_eq!((library.items.len(), library.absent, library.collections.len()), (1, 1, 1));
        let item = &library.items[0];
        assert_eq!(item.path, file.to_str().unwrap());
        assert_eq!((item.title.as_str(), item.authors.as_str(), item.year.as_str()), ("On Things", "Ada Byron; A Group", "2021"));
        assert_eq!((item.journal.as_str(), item.tags[0].as_str(), item.collections[0].as_str()), ("J. Things", "maths", "C1"));
        assert!(library.collections[0].parent.is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn files_on_other_computers_are_left_alone() {
        assert!(local_path("file://server/share/x.pdf").is_none());
        assert!(local_path("https://example.com/x.pdf").is_none());
    }

    #[test]
    fn says_what_to_switch_on() {
        assert_eq!(read(serve(vec![])).unwrap_err(), REFUSED);
        // A port nothing listens on.
        let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        assert_eq!(read(free).unwrap_err(), CLOSED);
    }
}
