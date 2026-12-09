// The lobby's save message (#1886), account message (#1889) and pinned files (#1891): see net/protocol.h. Beside
// protocol.cpp, which is past its size limit.
#include "net/protocol.h"

#include "snapshot_words.h"

namespace net {

namespace {

void write_text(ByteWriter &w, const std::string &text) {
	w.write_varint(text.size());
	w.write_bytes(std::span<const uint8_t>(reinterpret_cast<const uint8_t *>(text.data()), text.size()));
}

bool read_text(ByteReader &r, size_t limit, std::string &out) {
	size_t n = 0;
	if (!r.ok() || !words::read_count(r, limit, n)) {
		return false;
	}
	const auto bytes = r.read_bytes(n);
	if (!r.ok()) {
		return false;
	}
	out.assign(reinterpret_cast<const char *>(bytes.data()), bytes.size());
	return true;
}

} // namespace

bool encode_save(const SaveMessage &m, std::vector<uint8_t> &out) {
	if (m.text.size() > kMaxTextBytes) {
		return false;
	}
	ByteWriter w;
	write_id(w, MessageId::kSave);
	w.write_varint(m.rev);
	w.write_u32(m.rid);
	w.write_varint(m.text.size());
	w.write_bytes(std::span<const uint8_t>(reinterpret_cast<const uint8_t *>(m.text.data()), m.text.size()));
	out = w.data();
	return true;
}

bool decode_save(std::span<const uint8_t> bytes, SaveMessage &out) {
	ByteReader r(bytes);
	MessageId id = MessageId::kHello;
	if (!read_id(r, id) || id != MessageId::kSave) {
		return false;
	}
	SaveMessage m;
	m.rev = r.read_varint();
	m.rid = r.read_u32();
	size_t n = 0;
	if (!r.ok() || !words::read_count(r, kMaxTextBytes, n)) {
		return false;
	}
	const auto text = r.read_bytes(n);
	if (!r.ok() || !r.done()) {
		return false;
	}
	m.text.assign(reinterpret_cast<const char *>(text.data()), text.size());
	out = std::move(m);
	return true;
}

void pin_text(Hello &hello, const std::string &name, std::string_view text) {
	// combat_core's text_hash (pose_texts.cpp), which it keeps private: FNV-1a with every '\r' skipped.
	uint64_t h = combat::fnv1a(text.data(), 0);
	size_t from = 0;
	while (from < text.size()) {
		size_t cr = text.find('\r', from);
		if (cr == std::string_view::npos) {
			cr = text.size();
		}
		h = combat::fnv1a(text.data() + from, cr - from, h);
		from = cr + 1;
	}
	hello.content.push_back({name, h});
}

bool operator==(const AccountMessage &a, const AccountMessage &b) {
	return a.rid == b.rid && a.rev == b.rev && a.op == b.op && a.args == b.args;
}

bool encode_account(const AccountMessage &m, std::vector<uint8_t> &out) {
	if (m.op.size() > kMaxAccountOpBytes || m.args.size() > kMaxAccountArgsBytes) {
		return false;
	}
	ByteWriter w;
	write_id(w, MessageId::kAccount);
	w.write_u32(m.rid);
	w.write_varint(m.rev);
	write_text(w, m.op);
	write_text(w, m.args);
	out = w.data();
	return true;
}

bool decode_account(std::span<const uint8_t> bytes, AccountMessage &out) {
	ByteReader r(bytes);
	MessageId id = MessageId::kHello;
	if (!read_id(r, id) || id != MessageId::kAccount) {
		return false;
	}
	AccountMessage m;
	m.rid = r.read_u32();
	m.rev = r.read_varint();
	if (!read_text(r, kMaxAccountOpBytes, m.op) || !read_text(r, kMaxAccountArgsBytes, m.args) || !r.done()) {
		return false;
	}
	out = std::move(m);
	return true;
}

bool encode_market_text(MessageId id, const std::string &text, std::vector<uint8_t> &out) {
	const size_t limit = id == MessageId::kMarketQuery ? kMaxMarketQueryBytes : kMaxTextBytes;
	if ((id != MessageId::kMarketQuery && id != MessageId::kMarket) || text.size() > limit) {
		return false;
	}
	ByteWriter w;
	write_id(w, id);
	write_text(w, text);
	out = w.data();
	return true;
}

bool decode_market_text(std::span<const uint8_t> bytes, MessageId id, std::string &out) {
	ByteReader r(bytes);
	MessageId got = MessageId::kHello;
	const size_t limit = id == MessageId::kMarketQuery ? kMaxMarketQueryBytes : kMaxTextBytes;
	std::string text;
	if (!read_id(r, got) || got != id || !read_text(r, limit, text) || !r.done()) {
		return false;
	}
	out = std::move(text);
	return true;
}

} // namespace net
