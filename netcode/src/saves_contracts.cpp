// The save as the lobby sends it (saves_detail.h), with today's contracts (#1998, net/contracts.h): they are drawn
// from the name and the day, so a save read after midnight shows the new day's before any settle writes them.
#include "net/contracts.h"
#include "net/saves.h"

#include "saves_detail.h"

#include <nlohmann/json.hpp>

namespace net {

using nlohmann::json;

std::string save_detail::sent_text(const FileSaveStore &store, json save) {
	save.erase(kAuthHashKey);
	if (store.developer()) {
		save[kModeKey] = kDeveloper;
	}
	const ContractRules &contracts = store.rules().account.contracts;
	if (contracts.loaded) {
		refresh_contracts(contracts, save.value("name", std::string()), store.now_s(), save["contracts"]);
	}
	return save.dump();
}

} // namespace net
