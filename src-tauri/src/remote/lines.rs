use std::io::{self, BufRead};

pub enum Line {
    Text(Vec<u8>),
    End,
    TooLong,
}

/// One line without its newline, never holding more than `max` bytes of it.
pub fn read_line(reader: &mut impl BufRead, max: usize) -> io::Result<Line> {
    let mut line = Vec::new();
    loop {
        let buf = reader.fill_buf()?;
        if buf.is_empty() {
            return Ok(if line.is_empty() {
                Line::End
            } else {
                Line::Text(line)
            });
        }
        let (take, done) = match buf.iter().position(|&b| b == b'\n') {
            Some(i) => (i, true),
            None => (buf.len(), false),
        };
        if line.len() + take > max {
            return Ok(Line::TooLong);
        }
        line.extend_from_slice(&buf[..take]);
        reader.consume(take + usize::from(done));
        if done {
            return Ok(Line::Text(line));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufReader, Cursor};

    #[test]
    fn lines_are_bounded() {
        let mut input = Cursor::new(b"short\n\nlast".to_vec());
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::Text(t) if t == b"short"));
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::Text(t) if t.is_empty()));
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::Text(t) if t == b"last"));
        assert!(matches!(read_line(&mut input, 8).unwrap(), Line::End));
        let mut long = BufReader::with_capacity(4, Cursor::new(b"0123456789\n".to_vec()));
        assert!(matches!(read_line(&mut long, 8).unwrap(), Line::TooLong));
    }
}
