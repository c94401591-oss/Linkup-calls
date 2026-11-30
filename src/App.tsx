
import Call from "./Call.tsx";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import "./App.css";

type Page = "home" | "contacts" | "recent" | "call" | "profile";
type AuthMode = "login" | "signup";

type Profile = {
  user_id: string;
  username: string | null;
  display_name: string | null;
};

type FriendRequest = {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: "pending" | "accepted" | "declined";
};

type RequestWithProfile = {
  request: FriendRequest;
  profile: Profile | undefined;
};

type HostJoinRequest = {
  id: string;
  call_id: string;
  user_id: string;
  profile: Profile | undefined;
  joinCode: string;
};

type HostCallInvitation = {
  id: string;
  call_id: string;
  roomName: string;
  joinCode: string;
  host: Profile | undefined;
};

function generateMeetingCode() {
  const characters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const randomValues = new Uint32Array(6);

  crypto.getRandomValues(randomValues);

  return Array.from(randomValues)
    .map(value => characters[value % characters.length])
    .join("");
}

export default function App() {
  const [page, setPage] = useState<Page>("home");
  const [username, setUsername] = useState("");
  const [connectionStatus, setConnectionStatus] = useState("");

  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [signupUsername, setSignupUsername] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authBusy, setAuthBusy] = useState(false);

  const [profileUsername, setProfileUsername] = useState("");
  const [profileDisplayName, setProfileDisplayName] = useState("");
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");

  // Friend system
  const [searchResults, setSearchResults] = useState<Profile[]>([]);
  const [searchPerformed, setSearchPerformed] = useState(false);
  const [friends, setFriends] = useState<Profile[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<RequestWithProfile[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<RequestWithProfile[]>([]);
  const [friendLoading, setFriendLoading] = useState(false);
  const [friendBusy, setFriendBusy] = useState("");
  const [friendMessage, setFriendMessage] = useState("");

  // Calling
  const [callRoomId, setCallRoomId] = useState<string | null>(null);
  const [callMeetingCode, setCallMeetingCode] = useState<string | null>(null);
  const [callBusy, setCallBusy] = useState(false);
  const [callMessage, setCallMessage] = useState("");

  // Joining meetings
  const [joinCode, setJoinCode] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinMessage, setJoinMessage] = useState("");

  // Host meeting requests
  const [hostJoinRequests, setHostJoinRequests] = useState<HostJoinRequest[]>([]);
  const [hostRequestLoading, setHostRequestLoading] = useState(false);
  const [hostRequestBusy, setHostRequestBusy] = useState("");
  const [hostRequestMessage, setHostRequestMessage] = useState("");

  // Invitations sent to the signed-in user by friends who are hosting calls.
  const [hostCallInvitations, setHostCallInvitations] = useState<HostCallInvitation[]>([]);
  const [hostCallInvitationLoading, setHostCallInvitationLoading] = useState(false);
  const [hostCallInvitationBusy, setHostCallInvitationBusy] = useState("");
  const [hostCallInvitationMessage, setHostCallInvitationMessage] = useState("");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user.id) return;

    let cancelled = false;

    async function loadProfile() {
      setProfileLoading(true);

      const { data, error } = await supabase
        .from("profiles")
        .select("username, display_name")
        .eq("user_id", session!.user.id)
        .maybeSingle();

      if (cancelled) return;

      if (error) {
        setProfileMessage("Could not load profile: " + error.message);
      } else if (data) {
        setProfileUsername(data.username || "");
        setProfileDisplayName(data.display_name || "");
      }

      setProfileLoading(false);
    }

    loadProfile();

    return () => {
      cancelled = true;
    };
  }, [session?.user.id]);

  async function loadContacts() {
    if (!session) return;

    setFriendLoading(true);
    setFriendMessage("");

    try {
      const userId = session.user.id;

      const [incomingResult, outgoingResult, friendshipResult] =
        await Promise.all([
          supabase
            .from("friend_requests")
            .select("id, sender_id, receiver_id, status")
            .eq("receiver_id", userId)
            .eq("status", "pending"),

          supabase
            .from("friend_requests")
            .select("id, sender_id, receiver_id, status")
            .eq("sender_id", userId)
            .eq("status", "pending"),

          supabase
            .from("friendships")
            .select("id, user_one, user_two")
            .or(`user_one.eq.${userId},user_two.eq.${userId}`),
        ]);

      if (incomingResult.error) throw incomingResult.error;
      if (outgoingResult.error) throw outgoingResult.error;
      if (friendshipResult.error) throw friendshipResult.error;

      const incoming = (incomingResult.data || []) as FriendRequest[];
      const outgoing = (outgoingResult.data || []) as FriendRequest[];

      const friendshipRows = friendshipResult.data || [];

      const friendIds = friendshipRows.map(row =>
        row.user_one === userId ? row.user_two : row.user_one
      );

      const profileIds = [
        ...new Set([
          ...friendIds,
          ...incoming.map(request => request.sender_id),
          ...outgoing.map(request => request.receiver_id),
        ]),
      ];

      let profiles: Profile[] = [];

      if (profileIds.length > 0) {
        const { data, error } = await supabase
          .from("profiles")
          .select("user_id, username, display_name")
          .in("user_id", profileIds);

        if (error) throw error;
        profiles = (data || []) as Profile[];
      }

      const profileMap = new Map(
        profiles.map(profile => [profile.user_id, profile])
      );

      setFriends(
        friendIds
          .map(id => profileMap.get(id))
          .filter((profile): profile is Profile => Boolean(profile))
      );

      setIncomingRequests(
        incoming.map(request => ({
          request,
          profile: profileMap.get(request.sender_id),
        }))
      );

      setOutgoingRequests(
        outgoing.map(request => ({
          request,
          profile: profileMap.get(request.receiver_id),
        }))
      );
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setFriendMessage("Could not load friends: " + message);
    } finally {
      setFriendLoading(false);
    }
  }

  useEffect(() => {
    if (page === "contacts" && session) {
      loadContacts();
    }
  }, [page, session?.user.id]);

  async function searchFriends() {
    if (!session) return;

    const searchTerm = username.trim();

    setFriendMessage("");
    setSearchResults([]);
    setSearchPerformed(false);

    if (searchTerm.length < 2) {
      setFriendMessage("Enter at least 2 characters to search.");
      return;
    }

    setFriendBusy("search");

    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("user_id, username, display_name")
        .ilike("username", `%${searchTerm}%`)
        .neq("user_id", session.user.id)
        .limit(20);

      if (error) throw error;

      setSearchResults((data || []) as Profile[]);
      setSearchPerformed(true);
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setFriendMessage("Search failed: " + message);
    } finally {
      setFriendBusy("");
    }
  }

  async function sendFriendRequest(receiver: Profile) {
    if (!session) return;

    setFriendBusy(receiver.user_id);
    setFriendMessage("");

    try {
      const userId = session.user.id;

      const { data: existingFriend, error: friendshipError } = await supabase
        .from("friendships")
        .select("id")
        .or(
          `and(user_one.eq.${userId},user_two.eq.${receiver.user_id}),and(user_one.eq.${receiver.user_id},user_two.eq.${userId})`
        )
        .maybeSingle();

      if (friendshipError) throw friendshipError;

      if (existingFriend) {
        setFriendMessage("You're already friends with this person.");
        return;
      }

      const { data: outgoing, error: outgoingError } = await supabase
        .from("friend_requests")
        .select("id, status")
        .eq("sender_id", userId)
        .eq("receiver_id", receiver.user_id)
        .maybeSingle();

      if (outgoingError) throw outgoingError;

      if (outgoing?.status === "pending") {
        setFriendMessage("You've already sent this person a request.");
        return;
      }

      if (outgoing) {
        setFriendMessage(
          "A previous request exists for this person. You cannot send another yet."
        );
        return;
      }

      const { data: incoming, error: incomingError } = await supabase
        .from("friend_requests")
        .select("id, status")
        .eq("sender_id", receiver.user_id)
        .eq("receiver_id", userId)
        .maybeSingle();

      if (incomingError) throw incomingError;

      if (incoming?.status === "pending") {
        setFriendMessage(
          "This person has already requested you. Check incoming requests below."
        );
        return;
      }

      if (incoming) {
        setFriendMessage(
          "A previous request exists between you. You cannot send another yet."
        );
        return;
      }

      const { error } = await supabase
        .from("friend_requests")
        .insert({
          sender_id: userId,
          receiver_id: receiver.user_id,
          status: "pending",
        });

      if (error) throw error;

      setFriendMessage(
        `Friend request sent to ${receiver.display_name || receiver.username}!`
      );

      await loadContacts();
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setFriendMessage("Could not send request: " + message);
    } finally {
      setFriendBusy("");
    }
  }

  async function respondToRequest(
    request: FriendRequest,
    response: "accepted" | "declined"
  ) {
    setFriendBusy(request.id);
    setFriendMessage("");

    try {
      const { error } = await supabase
        .from("friend_requests")
        .update({ status: response })
        .eq("id", request.id)
        .eq("status", "pending");

      if (error) throw error;

      setFriendMessage(
        response === "accepted"
          ? "Friend request accepted! You're now friends."
          : "Friend request declined."
      );

      await loadContacts();
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setFriendMessage("Could not respond: " + message);
    } finally {
      setFriendBusy("");
    }
  }

  async function handleAuth() {
    setAuthMessage("");

    if (!email.trim() || !password) {
      setAuthMessage("Please enter your email and password.");
      return;
    }

    if (password.length < 6) {
      setAuthMessage("Your password must be at least 6 characters.");
      return;
    }

    if (authMode === "signup") {
      const cleanUsername = signupUsername.trim();
      const cleanDisplayName = displayName.trim();

      if (!/^[a-zA-Z0-9_]{3,20}$/.test(cleanUsername)) {
        setAuthMessage(
          "Username must be 3–20 characters using letters, numbers or underscores."
        );
        return;
      }

      if (!cleanDisplayName) {
        setAuthMessage("Please enter a display name.");
        return;
      }
    }

    setAuthBusy(true);

    try {
      if (authMode === "signup") {
        const cleanUsername = signupUsername.trim();
        const cleanDisplayName = displayName.trim();

        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              username: cleanUsername,
              display_name: cleanDisplayName,
            },
          },
        });

        if (error) throw error;

        if (data.session && data.user) {
          const { error: profileError } = await supabase
            .from("profiles")
            .upsert({
              user_id: data.user.id,
              username: cleanUsername,
              display_name: cleanDisplayName,
            });

          if (profileError) throw profileError;

          setAuthMessage("Account created successfully!");
        } else {
          setAuthMessage(
            "Account created! Check your email if confirmation is required."
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (error) throw error;
      }
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Something went wrong.";

      setAuthMessage(message);
    } finally {
      setAuthBusy(false);
    }
  }

  async function saveProfile() {
    setProfileMessage("");

    const cleanUsername = profileUsername.trim();
    const cleanDisplayName = profileDisplayName.trim();

    if (!/^[a-zA-Z0-9_]{3,20}$/.test(cleanUsername)) {
      setProfileMessage(
        "Username must be 3–20 characters using letters, numbers or underscores."
      );
      return;
    }

    if (!cleanDisplayName || cleanDisplayName.length > 40) {
      setProfileMessage("Display name must be between 1 and 40 characters.");
      return;
    }

    if (!session) return;

    setProfileBusy(true);

    try {
      const { error } = await supabase
        .from("profiles")
        .upsert(
          {
            user_id: session.user.id,
            username: cleanUsername,
            display_name: cleanDisplayName,
          },
          { onConflict: "user_id" }
        );

      if (error) throw error;

      setProfileMessage("Profile saved successfully!");
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setProfileMessage("Save failed: " + message);
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleLogout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      setAuthMessage(error.message);
    } else {
      setPage("home");
      setAuthMessage("");
      setPassword("");
      setHostJoinRequests([]);
    }
  }

  async function testSupabase() {
    setConnectionStatus("Testing connection...");

    try {
      const { error } = await supabase
        .from("profiles")
        .select("*")
        .limit(1);

      if (error) {
        setConnectionStatus("Supabase error: " + error.message);
      } else {
        setConnectionStatus("Supabase connected successfully!");
      }
    } catch {
      setConnectionStatus("Could not connect to Supabase.");
    }
  }

  // Load requests for meetings hosted by the signed-in user.
  async function loadHostJoinRequests() {
    if (!session) return;

    setHostRequestLoading(true);
    setHostRequestMessage("");

    try {
      const { data: rooms, error: roomError } = await supabase
        .from("call_rooms")
        .select("id, join_code")
        .eq("host_id", session.user.id)
        .eq("status", "active");

      if (roomError) throw roomError;

      if (!rooms || rooms.length === 0) {
        setHostJoinRequests([]);
        return;
      }

      const roomIds = rooms.map(room => room.id);

      const { data: requests, error: requestError } = await supabase
        .from("call_participants")
        .select("id, call_id, user_id")
        .in("call_id", roomIds)
        .eq("status", "invited");

      if (requestError) throw requestError;

      if (!requests || requests.length === 0) {
        setHostJoinRequests([]);
        return;
      }

      const userIds = [...new Set(requests.map(request => request.user_id))];

      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("user_id, username, display_name")
        .in("user_id", userIds);

      if (profileError) throw profileError;

      const profileMap = new Map(
        (profiles || []).map(profile => [
          profile.user_id,
          profile as Profile,
        ])
      );

      const roomMap = new Map(
        rooms.map(room => [room.id, room.join_code])
      );

      setHostJoinRequests(
        requests.map(request => ({
          ...request,
          profile: profileMap.get(request.user_id),
          joinCode: roomMap.get(request.call_id) || "",
        }))
      );
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setHostRequestMessage(
        "Could not load meeting requests: " + message
      );
    } finally {
      setHostRequestLoading(false);
    }
  }

  // Load friend invitations waiting for the signed-in user.
  async function loadHostCallInvitations() {
    if (!session) return;

    setHostCallInvitationLoading(true);
    setHostCallInvitationMessage("");

    try {
      const { data: invitations, error: invitationError } = await supabase
        .from("call_participants")
        .select("id, call_id")
        .eq("user_id", session.user.id)
        .eq("status", "host_invited");

      if (invitationError) throw invitationError;

      if (!invitations || invitations.length === 0) {
        setHostCallInvitations([]);
        return;
      }

      const roomIds = [...new Set(invitations.map(item => item.call_id))];
      const { data: rooms, error: roomError } = await supabase
        .from("call_rooms")
        .select("id, room_name, join_code, host_id, status")
        .in("id", roomIds)
        .eq("status", "active");

      if (roomError) throw roomError;

      const activeRooms = rooms || [];
      if (activeRooms.length === 0) {
        setHostCallInvitations([]);
        return;
      }

      const hostIds = [...new Set(activeRooms.map(room => room.host_id))];
      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("user_id, username, display_name")
        .in("user_id", hostIds);

      if (profileError) throw profileError;

      const roomMap = new Map(activeRooms.map(room => [room.id, room]));
      const profileMap = new Map(
        (profiles || []).map(profile => [profile.user_id, profile as Profile])
      );

      setHostCallInvitations(
        invitations
          .map(invitation => {
            const room = roomMap.get(invitation.call_id);
            if (!room) return null;

            return {
              id: invitation.id,
              call_id: invitation.call_id,
              roomName: room.room_name || "Link Up call",
              joinCode: room.join_code || "",
              host: profileMap.get(room.host_id),
            };
          })
          .filter((item): item is HostCallInvitation => item !== null)
      );
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";
      setHostCallInvitationMessage("Could not load friend invitations: " + message);
    } finally {
      setHostCallInvitationLoading(false);
    }
  }

  async function respondToHostCallInvitation(
    invitation: HostCallInvitation,
    response: "accepted" | "declined"
  ) {
    if (!session || hostCallInvitationBusy) return;

    setHostCallInvitationBusy(invitation.id);
    setHostCallInvitationMessage("");

    try {
      if (response === "accepted") {
        const { data: room, error: roomError } = await supabase
          .from("call_rooms")
          .select("id, join_code, status")
          .eq("id", invitation.call_id)
          .maybeSingle();

        if (roomError) throw roomError;
        if (!room || room.status !== "active") {
          throw new Error("This call has already ended.");
        }

        const { error: updateError } = await supabase
          .from("call_participants")
          .update({ status: "accepted", joined_at: new Date().toISOString() })
          .eq("id", invitation.id)
          .eq("user_id", session.user.id)
          .eq("status", "host_invited");

        if (updateError) throw updateError;

        setCallRoomId(room.id);
        setCallMeetingCode(room.join_code || invitation.joinCode);
        setHostCallInvitations(current => current.filter(item => item.id !== invitation.id));
        setPage("call");
      } else {
        const { error } = await supabase
          .from("call_participants")
          .update({ status: "declined", joined_at: null })
          .eq("id", invitation.id)
          .eq("user_id", session.user.id)
          .eq("status", "host_invited");

        if (error) throw error;
        setHostCallInvitations(current => current.filter(item => item.id !== invitation.id));
        setHostCallInvitationMessage("Invitation declined.");
      }
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";
      setHostCallInvitationMessage("Could not respond to invitation: " + message);
    } finally {
      setHostCallInvitationBusy("");
    }
  }

  // Refresh both invitation lists whenever the home page is opened.
  useEffect(() => {
    if (page === "home" && session) {
      loadHostJoinRequests();
      loadHostCallInvitations();
    }
  }, [page, session?.user.id]);

  // Keep invitations reasonably fresh while the user is on the home page.
  useEffect(() => {
    if (page !== "home" || !session) return;

    const timer = window.setInterval(() => {
      loadHostJoinRequests();
      loadHostCallInvitations();
    }, 6000);

    return () => window.clearInterval(timer);
  }, [page, session?.user.id]);

  // Host accepts or declines a request.
  async function respondToCallJoin(
    request: HostJoinRequest,
    response: "accepted" | "declined"
  ) {
    if (hostRequestBusy) return;

    setHostRequestBusy(request.id);
    setHostRequestMessage("");

    try {
      const { data, error } = await supabase.functions.invoke(
        "respond-call-join",
        {
          body: {
            roomId: request.call_id,
            userId: request.user_id,
            response,
          },
        }
      );

      if (error) {
        let message = error.message;
        const context = (error as { context?: unknown }).context;

        if (context instanceof Response) {
          try {
            const result = await context.clone().json();
            message = result.error || message;
          } catch {
            // Keep the original error message.
          }
        }

        throw new Error(message);
      }

      setHostRequestMessage(
        data?.message ||
          (response === "accepted"
            ? "Join request accepted!"
            : "Join request declined.")
      );

      await loadHostJoinRequests();
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setHostRequestMessage(
        "Could not respond to request: " + message
      );
    } finally {
      setHostRequestBusy("");
    }
  }

  async function joinMeeting() {
    if (!session || joinBusy) return;

    const cleanCode = joinCode.trim().toUpperCase();

    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(cleanCode)) {
      setJoinMessage("Enter a valid 6-character meeting code.");
      return;
    }

    setJoinBusy(true);
    setJoinMessage("Checking meeting code...");

    try {
      const { data, error } = await supabase.functions.invoke(
        "request-call-join",
        {
          body: { joinCode: cleanCode },
        }
      );

      if (error) {
        let message = error.message;
        const context = (error as { context?: unknown }).context;

        if (context instanceof Response) {
          try {
            const response = await context.clone().json();
            message = response.error || message;
          } catch {
            // Keep the original error message.
          }
        }

        setJoinMessage(message);
        return;
      }

      if (data?.status === "accepted" && data?.roomId) {
        setCallRoomId(data.roomId);
        setCallMeetingCode(cleanCode);
        setJoinMessage("");
        setPage("call");
        return;
      }

      if (data?.status === "invited") {
        setJoinMessage(
          "Request sent! Waiting for the host to accept. Enter the code again after they've accepted."
        );
        return;
      }

      setJoinMessage(data?.message || "Something unexpected happened.");
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setJoinMessage("Could not join meeting: " + message);
    } finally {
      setJoinBusy(false);
    }
  }

  async function startCall() {
    if (!session || callBusy) return;

    setCallBusy(true);
    setCallMessage("");

    let createdRoomId: string | null = null;

    try {
      let room: {
        id: string;
        room_name: string;
        join_code: string;
      } | null = null;

      for (let attempt = 0; attempt < 5; attempt++) {
        const roomName = `linkup-${crypto.randomUUID()}`;
        const joinCode = generateMeetingCode();

        const { data, error } = await supabase
          .from("call_rooms")
          .insert({
            room_name: roomName,
            host_id: session.user.id,
            status: "active",
            join_code: joinCode,
          })
          .select("id, room_name, join_code")
          .single();

        if (!error && data) {
          room = data;
          break;
        }

        if (error?.code === "23505") {
          continue;
        }

        throw error || new Error("Could not create meeting room.");
      }

      if (!room) {
        throw new Error(
          "Could not generate a unique meeting code. Please try again."
        );
      }

      createdRoomId = room.id;

      const { error: participantError } = await supabase
        .from("call_participants")
        .insert({
          call_id: room.id,
          user_id: session.user.id,
          status: "accepted",
          joined_at: new Date().toISOString(),
        });

      if (participantError) {
        await supabase
          .from("call_rooms")
          .update({ status: "ended" })
          .eq("id", room.id);

        throw participantError;
      }

      setCallRoomId(room.id);
      setCallMeetingCode(room.join_code);
      setPage("call");
    } catch (error) {
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : "Unknown error";

      setCallMessage("Could not start the call: " + message);

      if (createdRoomId) {
        await supabase
          .from("call_rooms")
          .update({ status: "ended" })
          .eq("id", createdRoomId);
      }
    } finally {
      setCallBusy(false);
    }
  }

  async function finishCall() {
    if (callRoomId) {
      await supabase
        .from("call_rooms")
        .update({ status: "ended" })
        .eq("id", callRoomId);
    }

    setCallRoomId(null);
    setCallMeetingCode(null);
    setPage("home");
  }

  const emptyStateStyle: React.CSSProperties = {
    padding: "22px",
    marginTop: "12px",
    borderRadius: "12px",
    background: "rgba(255,255,255,0.035)",
    border: "1px solid rgba(255,255,255,0.09)",
    textAlign: "center",
  };

  if (authLoading) {
    return <div className="app">Loading Link Up Calls...</div>;
  }

  if (!session) {
    return (
      <div className="app auth-screen">
        <div className="auth-card">
          <h1>
            link<span>up</span>
          </h1>
          <p className="subtitle">CALLS</p>

          <h2>
            {authMode === "login" ? "Welcome back" : "Create your account"}
          </h2>
          <p>
            {authMode === "login"
              ? "Sign in to continue to Link Up Calls."
              : "Join Link Up Calls and stay connected."}
          </p>

          <div className="auth-tabs">
            <button
              className={authMode === "login" ? "active" : ""}
              onClick={() => {
                setAuthMode("login");
                setAuthMessage("");
              }}
            >
              Log in
            </button>
            <button
              className={authMode === "signup" ? "active" : ""}
              onClick={() => {
                setAuthMode("signup");
                setAuthMessage("");
              }}
            >
              Sign up
            </button>
          </div>

          <form
            className="auth-form"
            onSubmit={e => {
              e.preventDefault();
              handleAuth();
            }}
          >
            {authMode === "signup" && (
              <>
                <label>Username</label>
                <input
                  type="text"
                  placeholder="Choose a username"
                  value={signupUsername}
                  onChange={e => setSignupUsername(e.target.value)}
                  minLength={3}
                  maxLength={20}
                  required
                />

                <label>Display name</label>
                <input
                  type="text"
                  placeholder="What should friends call you?"
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  maxLength={40}
                  required
                />
              </>
            )}

            <label>Email address</label>
            <input
              type="email"
              placeholder="Enter your email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
            />

            <label>Password</label>
            <input
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
            />

            <button type="submit" disabled={authBusy}>
              {authBusy
                ? "Please wait..."
                : authMode === "login"
                  ? "Log in"
                  : "Create account"}
            </button>
          </form>

          {authMessage && <p className="auth-message">{authMessage}</p>}

          <p className="auth-footer">
            LINK UP CALLS · CONNECT WITH YOUR PEOPLE
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      {page === "call" && callRoomId ? (
        <Call
          roomId={callRoomId}
          meetingCode={callMeetingCode || ""}
          onEndCall={finishCall}
          friends={friends}
          currentUserId={session.user.id}
        />
      ) : (
        <>
          <aside className="sidebar">
            <h1>
              link<span>up</span>
            </h1>
            <p className="subtitle">CALLS</p>

            <button className="nav-item" onClick={() => setPage("home")}>
              ⌂ Home
            </button>
            <button className="nav-item" onClick={() => setPage("recent")}>
              ☎ Recent calls
            </button>
            <button className="nav-item" onClick={() => setPage("contacts")}>
              ♧ Contacts
            </button>
            <button className="nav-item" onClick={() => setPage("profile")}>
              ⚙ My Profile
            </button>

            <div className="profile">
              <div className="avatar">
                {(profileDisplayName || profileUsername || session.user.email || "C")[0]?.toUpperCase()}
              </div>
              <div>
                <strong>{profileDisplayName || "Your profile"}</strong>
                <p>@{profileUsername || "username"}</p>
              </div>
            </div>

            <button className="nav-item" onClick={handleLogout}>
              Log out
            </button>
          </aside>

          <main className="main">
            {page === "home" && (
              <>
                <header>
                  <div>
                    <h2>Welcome to Link Up Calls</h2>
                    <p>Connect with your friends, wherever they are.</p>
                  </div>
                  <div className="online">● Online</div>
                </header>

                <section className="hero">
                  <div>
                    <span className="tag">LINK UP CALLS</span>
                    <h1>
                      Stay connected.<br />
                      <span>Stay together.</span>
                    </h1>
                    <p>Start a conversation with someone you know.</p>
                  </div>
                  <div className="hero-icon">☎</div>
                </section>

                <section className="search-section">
                  <h2>Find someone</h2>
                  <p>Enter a friend's Link Up username.</p>
                  <div className="search">
                    <input
                      placeholder="Search username..."
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                    />
                    <button
                      onClick={() => {
                        setPage("contacts");
                        searchFriends();
                      }}
                    >
                      Search
                    </button>
                  </div>
                </section>

                <section className="quick-actions">
                  <div className="action-card">
                    <div className="action-icon">☎</div>
                    <h3>Voice calls</h3>
                    <p>Talk with your friends.</p>
                    <button onClick={startCall} disabled={callBusy}>
                      {callBusy ? "Starting..." : "Start voice call"}
                    </button>
                  </div>

                  <div className="action-card">
                    <div className="action-icon">▣</div>
                    <h3>Video calls</h3>
                    <p>See your friends face to face.</p>
                    <button onClick={startCall} disabled={callBusy}>
                      {callBusy ? "Starting..." : "Start video call"}
                    </button>
                  </div>

                  <div className="action-card">
                    <div className="action-icon">♧</div>
                    <h3>Group calls</h3>
                    <p>Bring everyone together.</p>
                    <button onClick={() => setPage("contacts")}>
                      Find friends
                    </button>
                  </div>
                </section>

                {callMessage && (
                  <p className="auth-message">{callMessage}</p>
                )}

                {/* Friend invitations to join an active call */}
                <section className="page-content">
                  <div className="friend-heading">
                    <div>
                      <h2>Friend call invitations</h2>
                      <p>Friends who have invited you to join their call.</p>
                    </div>
                    <button
                      onClick={loadHostCallInvitations}
                      disabled={hostCallInvitationLoading}
                    >
                      {hostCallInvitationLoading ? "Refreshing..." : "Refresh"}
                    </button>
                  </div>

                  {hostCallInvitationMessage && (
                    <p className="auth-message">{hostCallInvitationMessage}</p>
                  )}

                  {hostCallInvitationLoading && hostCallInvitations.length === 0 ? (
                    <p className="muted">Checking for friend invitations...</p>
                  ) : hostCallInvitations.length === 0 ? (
                    <div style={emptyStateStyle}>
                      <div style={{ fontSize: "26px", marginBottom: "8px" }}>☎</div>
                      <strong>No friend call invitations</strong>
                      <p className="muted">When a friend invites you to a call, it will appear here.</p>
                    </div>
                  ) : (
                    hostCallInvitations.map(invitation => (
                      <div className="friend-card" key={invitation.id}>
                        <div className="small-avatar">
                          {(invitation.host?.display_name || invitation.host?.username || "?")[0].toUpperCase()}
                        </div>
                        <div className="friend-details">
                          <strong>{invitation.host?.display_name || "A friend"}</strong>
                          <p>@{invitation.host?.username || "unknown"} invited you to a call</p>
                        </div>
                        <button
                          onClick={() => respondToHostCallInvitation(invitation, "accepted")}
                          disabled={hostCallInvitationBusy !== ""}
                        >
                          {hostCallInvitationBusy === invitation.id ? "Joining..." : "Accept & join"}
                        </button>
                        <button
                          onClick={() => respondToHostCallInvitation(invitation, "declined")}
                          disabled={hostCallInvitationBusy !== ""}
                        >
                          Decline
                        </button>
                      </div>
                    ))
                  )}
                </section>

                {/* Incoming meeting requests */}
                <section className="page-content">
                  <div className="friend-heading">
                    <div>
                      <h2>Meeting requests</h2>
                      <p>People waiting to join your meetings.</p>
                    </div>

                    <button
                      onClick={loadHostJoinRequests}
                      disabled={hostRequestLoading}
                    >
                      {hostRequestLoading ? "Refreshing..." : "Refresh requests"}
                    </button>
                  </div>

                  {hostRequestMessage && (
                    <p className="auth-message">{hostRequestMessage}</p>
                  )}

                  {hostRequestLoading ? (
                    <p className="muted">Checking for meeting requests...</p>
                  ) : hostJoinRequests.length === 0 ? (
                    <div style={emptyStateStyle}>
                      <div style={{ fontSize: "26px", marginBottom: "8px" }}>
                        ♧
                      </div>
                      <strong>No meeting requests</strong>
                      <p className="muted">
                        When someone enters one of your meeting codes, their request will appear here.
                      </p>
                    </div>
                  ) : (
                    hostJoinRequests.map(request => (
                      <div className="friend-card" key={request.id}>
                        <div className="small-avatar">
                          {(request.profile?.display_name ||
                            request.profile?.username ||
                            "?")[0].toUpperCase()}
                        </div>

                        <div className="friend-details">
                          <strong>
                            {request.profile?.display_name || "Unknown user"}
                          </strong>
                          <p>
                            @{request.profile?.username || "unknown"}
                          </p>
                          <p className="muted">
                            Meeting code: {request.joinCode}
                          </p>
                        </div>

                        <button
                          onClick={() =>
                            respondToCallJoin(request, "accepted")
                          }
                          disabled={hostRequestBusy !== ""}
                        >
                          {hostRequestBusy === request.id
                            ? "Please wait..."
                            : "Accept"}
                        </button>

                        <button
                          onClick={() =>
                            respondToCallJoin(request, "declined")
                          }
                          disabled={hostRequestBusy !== ""}
                        >
                          Decline
                        </button>
                      </div>
                    ))
                  )}
                </section>

                {/* Join a meeting */}
                <section className="page-content">
                  <h2>Join a meeting</h2>
                  <p>Enter the six-character code shared by your friend.</p>

                  <div className="search">
                    <input
                      type="text"
                      placeholder="Enter meeting code..."
                      value={joinCode}
                      onChange={e => {
                        setJoinCode(
                          e.target.value
                            .toUpperCase()
                            .replace(/[^A-HJ-NP-Z2-9]/g, "")
                            .slice(0, 6)
                        );
                        setJoinMessage("");
                      }}
                      onKeyDown={e => {
                        if (e.key === "Enter") joinMeeting();
                      }}
                      maxLength={6}
                    />

                    <button
                      onClick={joinMeeting}
                      disabled={joinBusy || joinCode.length !== 6}
                    >
                      {joinBusy ? "Checking..." : "Join meeting"}
                    </button>
                  </div>

                  {joinMessage && (
                    <p className="auth-message">{joinMessage}</p>
                  )}
                </section>

                <section className="page-content">
                  <h2>Database connection</h2>
                  <p>Check whether Link Up Calls can reach Supabase.</p>
                  <button onClick={testSupabase}>
                    Test Supabase connection
                  </button>
                  {connectionStatus && <p>{connectionStatus}</p>}
                </section>
              </>
            )}

            {page === "contacts" && (
              <section className="page-content">
                <h2>Friends & Contacts</h2>
                <p>Find your friends and manage your friend requests.</p>

                <div className="search">
                  <input
                    placeholder="Search by username..."
                    value={username}
                    onChange={e => {
                      setUsername(e.target.value);
                      setSearchPerformed(false);
                    }}
                    onKeyDown={e => {
                      if (e.key === "Enter") searchFriends();
                    }}
                  />
                  <button
                    onClick={searchFriends}
                    disabled={friendBusy === "search"}
                  >
                    {friendBusy === "search" ? "Searching..." : "Search"}
                  </button>
                </div>

                {friendMessage && (
                  <p className="auth-message">{friendMessage}</p>
                )}

                {searchPerformed && searchResults.length === 0 && (
                  <div style={emptyStateStyle}>
                    <div style={{ fontSize: "28px", marginBottom: "8px" }}>⌕</div>
                    <strong>No users found</strong>
                    <p className="muted">
                      We couldn't find anyone with that username. Check the spelling or try another search.
                    </p>
                  </div>
                )}

                {searchResults.length > 0 && (
                  <div className="friend-section">
                    <h2>Search results</h2>

                    {searchResults.map(profile => (
                      <div className="friend-card" key={profile.user_id}>
                        <div className="small-avatar">
                          {(profile.display_name || profile.username || "?")[0].toUpperCase()}
                        </div>

                        <div className="friend-details">
                          <strong>{profile.display_name || profile.username}</strong>
                          <p>@{profile.username}</p>
                        </div>

                        <button
                          onClick={() => sendFriendRequest(profile)}
                          disabled={friendBusy !== ""}
                        >
                          {friendBusy === profile.user_id
                            ? "Sending..."
                            : "Add friend"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="friend-section">
                  <div className="friend-heading">
                    <h2>Incoming requests</h2>
                    <button onClick={loadContacts} disabled={friendLoading}>
                      {friendLoading ? "Refreshing..." : "Refresh"}
                    </button>
                  </div>

                  {friendLoading ? (
                    <p className="muted">Loading requests...</p>
                  ) : incomingRequests.length === 0 ? (
                    <div style={emptyStateStyle}>
                      <div style={{ fontSize: "25px", marginBottom: "8px" }}>↙</div>
                      <strong>No incoming requests</strong>
                      <p className="muted">
                        When someone adds you, their request will appear here.
                      </p>
                    </div>
                  ) : (
                    incomingRequests.map(item => (
                      <div className="friend-card" key={item.request.id}>
                        <div className="small-avatar">
                          {(item.profile?.display_name || item.profile?.username || "?")[0].toUpperCase()}
                        </div>

                        <div className="friend-details">
                          <strong>
                            {item.profile?.display_name || "Unknown user"}
                          </strong>
                          <p>@{item.profile?.username || "unknown"}</p>
                        </div>

                        <button
                          onClick={() =>
                            respondToRequest(item.request, "accepted")
                          }
                          disabled={friendBusy !== ""}
                        >
                          Accept
                        </button>

                        <button
                          onClick={() =>
                            respondToRequest(item.request, "declined")
                          }
                          disabled={friendBusy !== ""}
                        >
                          Decline
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className="friend-section">
                  <h2>Sent requests</h2>

                  {outgoingRequests.length === 0 ? (
                    <div style={emptyStateStyle}>
                      <div style={{ fontSize: "25px", marginBottom: "8px" }}>↗</div>
                      <strong>No sent requests</strong>
                      <p className="muted">
                        Friend requests you send will appear here while they're waiting for a response.
                      </p>
                    </div>
                  ) : (
                    outgoingRequests.map(item => (
                      <div className="friend-card" key={item.request.id}>
                        <div className="small-avatar">
                          {(item.profile?.display_name || item.profile?.username || "?")[0].toUpperCase()}
                        </div>

                        <div className="friend-details">
                          <strong>
                            {item.profile?.display_name || "Unknown user"}
                          </strong>
                          <p>@{item.profile?.username || "unknown"}</p>
                        </div>

                        <span className="muted">Pending</span>
                      </div>
                    ))
                  )}
                </div>

                <div className="friend-section">
                  <h2>My friends ({friends.length})</h2>

                  {friends.length === 0 ? (
                    <div style={emptyStateStyle}>
                      <div style={{ fontSize: "28px", marginBottom: "8px" }}>♧</div>
                      <strong>Your friend list is empty</strong>
                      <p className="muted">
                        Search for someone by username and send them a friend request to get started.
                      </p>
                    </div>
                  ) : (
                    friends.map(friend => (
                      <div className="friend-card" key={friend.user_id}>
                        <div className="small-avatar">
                          {(friend.display_name || friend.username || "?")[0].toUpperCase()}
                        </div>

                        <div className="friend-details">
                          <strong>
                            {friend.display_name || friend.username}
                          </strong>
                          <p>@{friend.username}</p>
                        </div>

                        <span className="online">● Friend</span>
                      </div>
                    ))
                  )}
                </div>
              </section>
            )}

            {page === "recent" && (
              <section className="page-content">
                <h2>Recent calls</h2>
                <p className="muted">
                  Your call history will appear here once calling is connected.
                </p>
              </section>
            )}

            {page === "profile" && (
              <section className="page-content">
                <h2>My Profile</h2>
                <p>Manage how your friends see you on Link Up Calls.</p>

                {profileLoading ? (
                  <p>Loading your profile...</p>
                ) : (
                  <div className="auth-form">
                    <label>Username</label>
                    <input
                      type="text"
                      placeholder="Choose a username"
                      value={profileUsername}
                      onChange={e => setProfileUsername(e.target.value)}
                      minLength={3}
                      maxLength={20}
                    />

                    <p className="muted">
                      3–20 characters. Letters, numbers and underscores only.
                    </p>

                    <label>Display name</label>
                    <input
                      type="text"
                      placeholder="Your display name"
                      value={profileDisplayName}
                      onChange={e => setProfileDisplayName(e.target.value)}
                      maxLength={40}
                    />

                    <label>Email address</label>
                    <input
                      type="email"
                      value={session.user.email || ""}
                      disabled
                    />

                    <button onClick={saveProfile} disabled={profileBusy}>
                      {profileBusy ? "Saving..." : "Save profile"}
                    </button>

                    {profileMessage && (
                      <p className="auth-message">{profileMessage}</p>
                    )}
                  </div>
                )}
              </section>
            )}

            <footer>LINK UP CALLS · CONNECT WITH YOUR PEOPLE</footer>
          </main>
        </>
      )}
    </div>
  );
}
