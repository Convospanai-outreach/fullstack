// The liveness probe does not touch the database.
const URL_TO_PING = "https://app.craftmyfunnel.live/api/health?probe=live";

export default {
	async scheduled() {
		const res = await fetch(URL_TO_PING);
		if (!res.ok) throw new Error(`keep-warm ping failed: ${res.status}`);
	},
};
