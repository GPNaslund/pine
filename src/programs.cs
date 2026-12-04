// pine's helper for running programs on Windows: lists processes (with each one's parent, age,
// command line and PINE_GROUP marker from its PEB), lists listening TCP ports (IPv4 and IPv6),
// and terminates process trees directly through Win32 APIs.
//
// Built by pine with the C# compiler every Windows carries (src/csharp.ts) as /target:winexe
// (Windows GUI subsystem), so starting it from a detached/console-less daemon never allocates a
// console, never spawns conhost.exe, never flashes a window and never steals keyboard focus.
// C# 5 only: no string interpolation, no expression bodies, no out var, no null-conditional ops.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class Program
{
	const uint TH32CS_SNAPPROCESS = 0x00000002;
	const uint PROCESS_TERMINATE = 0x0001;
	const uint PROCESS_VM_READ = 0x0010;
	const uint PROCESS_QUERY_INFORMATION = 0x0400;
	const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
	const uint MEM_COMMIT = 0x1000;
	const uint PAGE_NOACCESS = 0x01;
	const uint PAGE_GUARD = 0x100;
	const int AF_INET = 2;
	const int AF_INET6 = 23;
	const int TCP_TABLE_OWNER_PID_LISTENER = 3;
	const uint ERROR_INSUFFICIENT_BUFFER = 122;

	[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
	struct PROCESSENTRY32W
	{
		public uint dwSize;
		public uint cntUsage;
		public uint th32ProcessID;
		public IntPtr th32DefaultHeapID;
		public uint th32ModuleID;
		public uint cntThreads;
		public uint th32ParentProcessID;
		public int pcPriClassBase;
		public uint dwFlags;
		[MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
		public string szExeFile;
	}

	[StructLayout(LayoutKind.Sequential)]
	struct PROCESS_BASIC_INFORMATION
	{
		public IntPtr Reserved1;
		public IntPtr PebBaseAddress;
		public IntPtr Reserved2_0;
		public IntPtr Reserved2_1;
		public IntPtr UniqueProcessId;
		public IntPtr InheritedFromUniqueProcessId;
	}

	[StructLayout(LayoutKind.Sequential)]
	struct MEMORY_BASIC_INFORMATION
	{
		public IntPtr BaseAddress;
		public IntPtr AllocationBase;
		public uint AllocationProtect;
		public IntPtr RegionSize;
		public uint State;
		public uint Protect;
		public uint Type;
	}

	[DllImport("kernel32.dll", SetLastError = true)]
	static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

	[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
	static extern bool Process32FirstW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

	[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
	static extern bool Process32NextW(IntPtr hSnapshot, ref PROCESSENTRY32W lppe);

	[DllImport("kernel32.dll", SetLastError = true)]
	static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

	[DllImport("kernel32.dll", SetLastError = true)]
	static extern bool CloseHandle(IntPtr hObject);

	[DllImport("kernel32.dll", SetLastError = true)]
	static extern bool GetProcessTimes(IntPtr hProcess, out long lpCreationTime, out long lpExitTime, out long lpKernelTime, out long lpUserTime);

	[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
	static extern bool QueryFullProcessImageNameW(IntPtr hProcess, uint dwFlags, StringBuilder lpExeName, ref uint lpdwSize);

	[DllImport("kernel32.dll", SetLastError = true)]
	static extern bool ReadProcessMemory(IntPtr hProcess, IntPtr lpBaseAddress, byte[] lpBuffer, IntPtr nSize, out IntPtr lpNumberOfBytesRead);

	[DllImport("kernel32.dll", SetLastError = true)]
	static extern IntPtr VirtualQueryEx(IntPtr hProcess, IntPtr lpAddress, out MEMORY_BASIC_INFORMATION lpBuffer, IntPtr dwLength);

	[DllImport("kernel32.dll", SetLastError = true)]
	static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

	[DllImport("ntdll.dll")]
	static extern int NtQueryInformationProcess(IntPtr processHandle, int processInformationClass, ref PROCESS_BASIC_INFORMATION processInformation, int processInformationLength, out int returnLength);

	[DllImport("iphlpapi.dll", SetLastError = true)]
	static extern uint GetExtendedTcpTable(IntPtr pTcpTable, ref int pdwSize, bool bOrder, int ulAf, int tableClass, uint reserved);

	static bool ReadBytes(IntPtr hProcess, IntPtr addr, byte[] buf)
	{
		IntPtr read;
		return ReadProcessMemory(hProcess, addr, buf, (IntPtr)buf.Length, out read) && read.ToInt64() == buf.Length;
	}

	static bool ReadPtr(IntPtr hProcess, IntPtr addr, out IntPtr value)
	{
		value = IntPtr.Zero;
		byte[] buf = new byte[IntPtr.Size];
		if (!ReadBytes(hProcess, addr, buf)) return false;
		value = IntPtr.Size == 8 ? new IntPtr(BitConverter.ToInt64(buf, 0)) : new IntPtr(BitConverter.ToInt32(buf, 0));
		return true;
	}

	static void ReadPeb(IntPtr hProcess, out string commandLine, out uint pineGroup, out int isLeader)
	{
		commandLine = null;
		pineGroup = 0;
		isLeader = 0;
		PROCESS_BASIC_INFORMATION pbi = new PROCESS_BASIC_INFORMATION();
		int retLen;
		if (NtQueryInformationProcess(hProcess, 0, ref pbi, Marshal.SizeOf(typeof(PROCESS_BASIC_INFORMATION)), out retLen) != 0) return;
		if (pbi.PebBaseAddress == IntPtr.Zero) return;
		bool is64 = IntPtr.Size == 8;
		IntPtr paramsPtr;
		if (!ReadPtr(hProcess, IntPtr.Add(pbi.PebBaseAddress, is64 ? 0x20 : 0x10), out paramsPtr) || paramsPtr == IntPtr.Zero) return;

		// RTL_USER_PROCESS_PARAMETERS.CommandLine (UNICODE_STRING)
		byte[] lenBuf = new byte[2];
		if (ReadBytes(hProcess, IntPtr.Add(paramsPtr, is64 ? 0x70 : 0x40), lenBuf))
		{
			int cmdBytes = BitConverter.ToUInt16(lenBuf, 0);
			IntPtr cmdBufPtr;
			if (cmdBytes > 0 && ReadPtr(hProcess, IntPtr.Add(paramsPtr, is64 ? 0x78 : 0x44), out cmdBufPtr) && cmdBufPtr != IntPtr.Zero)
			{
				if (cmdBytes > 32768) cmdBytes = 32768;
				byte[] cmdBuf = new byte[cmdBytes];
				IntPtr read;
				if (ReadProcessMemory(hProcess, cmdBufPtr, cmdBuf, (IntPtr)cmdBytes, out read) && read.ToInt64() >= 2)
				{
					int valid = (int)(read.ToInt64() & ~1L);
					commandLine = Encoding.Unicode.GetString(cmdBuf, 0, valid);
				}
			}
		}

		// RTL_USER_PROCESS_PARAMETERS.Environment (double-NUL-terminated UTF-16LE block)
		IntPtr envPtr;
		if (!ReadPtr(hProcess, IntPtr.Add(paramsPtr, is64 ? 0x80 : 0x48), out envPtr) || envPtr == IntPtr.Zero) return;
		MEMORY_BASIC_INFORMATION mbi;
		if (VirtualQueryEx(hProcess, envPtr, out mbi, (IntPtr)Marshal.SizeOf(typeof(MEMORY_BASIC_INFORMATION))) == IntPtr.Zero) return;
		if (mbi.State != MEM_COMMIT || (mbi.Protect & 0xFF) == PAGE_NOACCESS || (mbi.Protect & PAGE_GUARD) != 0) return;
		long offset = envPtr.ToInt64() - mbi.BaseAddress.ToInt64();
		long avail = mbi.RegionSize.ToInt64() - offset;
		if (offset < 0 || avail < 4) return;
		int toRead = (int)Math.Min(avail, 262144L);
		byte[] envBuf = new byte[toRead];
		IntPtr envRead;
		if (!ReadProcessMemory(hProcess, envPtr, envBuf, (IntPtr)toRead, out envRead) || envRead.ToInt64() < 4) return;
		int nChars = (int)(envRead.ToInt64() / 2);
		string envText = Encoding.Unicode.GetString(envBuf, 0, nChars * 2);
		int pos = 0;
		while (pos < envText.Length)
		{
			int nul = envText.IndexOf('\0', pos);
			if (nul < 0) nul = envText.Length;
			if (nul == pos) break;
			string entry = envText.Substring(pos, nul - pos);
			if (entry.Length > 11 && entry.StartsWith("PINE_GROUP=", StringComparison.OrdinalIgnoreCase))
			{
				uint parsed;
				if (uint.TryParse(entry.Substring(11), out parsed) && parsed > 0) pineGroup = parsed;
			}
			else if (entry.Equals("PINE_GROUP_LEADER=1", StringComparison.OrdinalIgnoreCase))
			{
				isLeader = 1;
			}
			pos = nul + 1;
		}
	}

	static string Clean(string text)
	{
		if (string.IsNullOrEmpty(text)) return "";
		StringBuilder b = new StringBuilder(text.Length);
		for (int i = 0; i < text.Length; i++)
		{
			char ch = text[i];
			if (ch == '\r' || ch == '\n' || ch == '\t' || ch == '\0') b.Append(' ');
			else b.Append(ch);
		}
		return b.ToString().Trim();
	}

	static void WriteTcpListeners(TextWriter stdout, int family, int rowSize, int portOffset, int pidOffset, HashSet<long> seen)
	{
		int size = 0;
		uint res = GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, TCP_TABLE_OWNER_PID_LISTENER, 0);
		if (res != ERROR_INSUFFICIENT_BUFFER && res != 0) return;
		if (size < 4) return;
		for (int attempt = 0; attempt < 4; attempt++)
		{
			IntPtr buf = Marshal.AllocHGlobal(size);
			try
			{
				res = GetExtendedTcpTable(buf, ref size, false, family, TCP_TABLE_OWNER_PID_LISTENER, 0);
				if (res == ERROR_INSUFFICIENT_BUFFER) continue;
				if (res != 0) return;
				int count = Marshal.ReadInt32(buf, 0);
				if (count <= 0 || 4L + (long)count * rowSize > size) return;
				for (int i = 0; i < count; i++)
				{
					int row = 4 + i * rowSize;
					uint rawPort = (uint)Marshal.ReadInt32(buf, row + portOffset);
					int port = (int)(((rawPort & 0xFF) << 8) | ((rawPort >> 8) & 0xFF));
					uint pid = (uint)Marshal.ReadInt32(buf, row + pidOffset);
					if (pid == 0 || port <= 0) continue;
					long key = ((long)pid << 16) | (uint)port;
					if (seen.Add(key)) stdout.WriteLine("L\t" + pid + "\t" + port);
				}
				return;
			}
			finally
			{
				Marshal.FreeHGlobal(buf);
			}
		}
	}

	static int ListProcesses(TextWriter stdout)
	{
		IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
		if (snap == IntPtr.Zero || snap == new IntPtr(-1)) return 1;
		try
		{
			long nowFt = DateTime.UtcNow.ToFileTimeUtc();
			PROCESSENTRY32W entry = new PROCESSENTRY32W();
			entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
			if (!Process32FirstW(snap, ref entry)) return 1;
			do
			{
				uint pid = entry.th32ProcessID;
				uint parent = entry.th32ParentProcessID;
				long seconds = 0;
				uint pineGroup = 0;
				int isLeader = 0;
				string cmd = null;
				if (pid > 0)
				{
					bool canVmRead = true;
					IntPtr h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid);
					if (h == IntPtr.Zero)
					{
						canVmRead = false;
						h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
					}
					if (h != IntPtr.Zero)
					{
						try
						{
							long createFt, exitFt, kernelFt, userFt;
							if (GetProcessTimes(h, out createFt, out exitFt, out kernelFt, out userFt) && createFt > 0 && nowFt >= createFt)
							{
								seconds = (nowFt - createFt) / 10000000L;
							}
							if (canVmRead) ReadPeb(h, out cmd, out pineGroup, out isLeader);
							if (string.IsNullOrEmpty(cmd))
							{
								StringBuilder sb = new StringBuilder(1024);
								uint cap = (uint)sb.Capacity;
								if (QueryFullProcessImageNameW(h, 0, sb, ref cap) && cap > 0) cmd = sb.ToString();
							}
						}
						finally
						{
							CloseHandle(h);
						}
					}
				}
				if (string.IsNullOrEmpty(cmd)) cmd = entry.szExeFile ?? "";
				stdout.WriteLine("P\t" + pid + "\t" + parent + "\t" + seconds + "\t" + pineGroup + "\t" + isLeader + "\t" + Clean(cmd));
			}
			while (Process32NextW(snap, ref entry));
		}
		finally
		{
			CloseHandle(snap);
		}
		HashSet<long> seenPorts = new HashSet<long>();
		WriteTcpListeners(stdout, AF_INET, 24, 8, 20, seenPorts);
		WriteTcpListeners(stdout, AF_INET6, 56, 20, 52, seenPorts);
		return 0;
	}

	static long CreationTimeOf(uint pid)
	{
		IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
		if (h == IntPtr.Zero) return 0;
		try
		{
			long createFt, exitFt, kernelFt, userFt;
			return GetProcessTimes(h, out createFt, out exitFt, out kernelFt, out userFt) ? createFt : 0;
		}
		finally
		{
			CloseHandle(h);
		}
	}

	static int KillTrees(string[] args, TextWriter stdout)
	{
		HashSet<uint> roots = new HashSet<uint>();
		for (int i = 1; i < args.Length; i++)
		{
			uint pid;
			if (uint.TryParse(args[i], out pid) && pid > 0) roots.Add(pid);
		}
		if (roots.Count == 0)
		{
			stdout.WriteLine("0");
			return 0;
		}
		Dictionary<uint, List<uint>> children = new Dictionary<uint, List<uint>>();
		Dictionary<uint, long> created = new Dictionary<uint, long>();
		IntPtr snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
		if (snap != IntPtr.Zero && snap != new IntPtr(-1))
		{
			try
			{
				PROCESSENTRY32W entry = new PROCESSENTRY32W();
				entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
				if (Process32FirstW(snap, ref entry))
				{
					do
					{
						uint pid = entry.th32ProcessID;
						uint parent = entry.th32ParentProcessID;
						if (pid == 0 || parent == 0 || pid == parent) continue;
						List<uint> list;
						if (!children.TryGetValue(parent, out list))
						{
							list = new List<uint>();
							children[parent] = list;
						}
						list.Add(pid);
					}
					while (Process32NextW(snap, ref entry));
				}
			}
			finally
			{
				CloseHandle(snap);
			}
		}
		HashSet<uint> targets = new HashSet<uint>();
		Queue<uint> queue = new Queue<uint>();
		foreach (uint root in roots)
		{
			if (targets.Add(root)) queue.Enqueue(root);
		}
		while (queue.Count > 0)
		{
			uint cur = queue.Dequeue();
			long parentTime;
			if (!created.TryGetValue(cur, out parentTime))
			{
				parentTime = CreationTimeOf(cur);
				created[cur] = parentTime;
			}
			List<uint> kids;
			if (!children.TryGetValue(cur, out kids)) continue;
			for (int i = 0; i < kids.Count; i++)
			{
				uint kid = kids[i];
				if (targets.Contains(kid)) continue;
				long kidTime;
				if (!created.TryGetValue(kid, out kidTime))
				{
					kidTime = CreationTimeOf(kid);
					created[kid] = kidTime;
				}
				// A child older than its parent means the parent PID was reused by another process.
				if (parentTime > 0 && kidTime > 0 && kidTime < parentTime) continue;
				targets.Add(kid);
				queue.Enqueue(kid);
			}
		}
		int killed = 0;
		foreach (uint pid in targets)
		{
			IntPtr h = OpenProcess(PROCESS_TERMINATE, false, pid);
			if (h == IntPtr.Zero) continue;
			try
			{
				if (TerminateProcess(h, 1)) killed++;
			}
			finally
			{
				CloseHandle(h);
			}
		}
		stdout.WriteLine(killed > 0 ? "1" : "0");
		return 0;
	}

	static int Main(string[] args)
	{
		StreamWriter stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
		try
		{
			string cmd = args.Length > 0 ? args[0] : "list";
			int code;
			if (cmd == "list") code = ListProcesses(stdout);
			else if (cmd == "kill") code = KillTrees(args, stdout);
			else return 2;
			stdout.Flush();
			return code;
		}
		catch
		{
			return 1;
		}
	}
}
