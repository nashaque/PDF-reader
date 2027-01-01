//! Addresses for looking up selected text in the user's browser.

use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

/// Long addresses are cut short by some browsers and sites.
const MAX_QUERY: usize = 6000;

pub fn address(site: &str, text: &str) -> Option<String> {
    let base = match site {
        "claude" => "https://claude.ai/new?q=",
        "chatgpt" => "https://chatgpt.com/?q=",
        "google" => "https://www.google.com/search?q=",
        _ => return None,
    };
    let mut url = String::from(base);
    for c in text.trim().chars() {
        let mut buffer = [0; 4];
        let encoded = utf8_percent_encode(c.encode_utf8(&mut buffer), NON_ALPHANUMERIC).to_string();
        if url.len() - base.len() + encoded.len() > MAX_QUERY {
            break;
        }
        url.push_str(&encoded);
    }
    (url.len() > base.len()).then_some(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_sites_and_only_as_a_query() {
        assert_eq!(address("google", " a&b=c #1 ").unwrap(), "https://www.google.com/search?q=a%26b%3Dc%20%231");
        assert_eq!(address("claude", "é\"").unwrap(), "https://claude.ai/new?q=%C3%A9%22");
        assert!(address("https://example.com/", "x").is_none());
        assert!(address("google", "  ").is_none());
        let long = address("chatgpt", &"é".repeat(9000)).unwrap();
        assert!(long.len() <= "https://chatgpt.com/?q=".len() + MAX_QUERY && long.ends_with("%A9"));
    }
}
