//! Small session caches. A hit takes one hash lookup. Only eviction scans
//! the entries, bounded by the maximum number of commits per session.
use std::collections::HashMap;

pub(crate) struct Cache<T> {
    entries: HashMap<String, Entry<T>>,
    clock: u64,
    weight: usize,
    capacity: usize,
    max_weight: usize,
}

struct Entry<T> {
    value: T,
    used: u64,
    weight: usize,
}

impl<T> Cache<T> {
    pub(crate) fn new(capacity: usize, max_weight: usize) -> Self {
        Self {
            entries: HashMap::new(),
            clock: 0,
            weight: 0,
            capacity,
            max_weight,
        }
    }

    pub(crate) fn contains(&self, key: &str) -> bool {
        self.entries.contains_key(key)
    }

    pub(crate) fn get(&mut self, key: &str) -> Option<&T> {
        let entry = self.entries.get_mut(key)?;
        self.clock += 1;
        entry.used = self.clock;
        Some(&entry.value)
    }

    pub(crate) fn insert(&mut self, key: String, value: T, weight: usize) {
        if let Some(old) = self.entries.remove(&key) {
            self.weight -= old.weight;
        }
        if weight > self.max_weight || self.capacity == 0 {
            return;
        }
        while self.entries.len() >= self.capacity || self.weight + weight > self.max_weight {
            let oldest = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.used)
                .unwrap()
                .0
                .clone();
            self.weight -= self.entries.remove(&oldest).unwrap().weight;
        }
        self.clock += 1;
        self.weight += weight;
        self.entries.insert(
            key,
            Entry {
                value,
                used: self.clock,
                weight,
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retains_recent_entries_and_bounds_total_weight() {
        let mut cache = Cache::new(2, 10);
        cache.insert("a".into(), 1, 4);
        cache.insert("b".into(), 2, 4);
        assert_eq!(cache.get("a"), Some(&1));
        cache.insert("c".into(), 3, 4);
        assert!(cache.get("b").is_none());
        assert_eq!(cache.get("a"), Some(&1));
        cache.insert("a".into(), 4, 7);
        assert!(cache.get("c").is_none());
        cache.insert("large".into(), 5, 11);
        assert!(cache.get("large").is_none());
        assert_eq!(cache.get("a"), Some(&4));
    }
}
